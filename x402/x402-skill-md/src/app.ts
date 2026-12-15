import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  paywall,
  activeRails,
  paymentReceipt,
  type RoutePrecheck,
  type RoutePrices,
} from "./payments.js";
import { ROUTE_SCHEMAS } from "./schemas.js";
import { openapiToSkillMd, type GenerateResult } from "./generate.js";
import { validateSkillMd } from "./validate.js";
import { RULES, SKILL_MD_VERSION, DEFAULT_RAILS } from "./spec.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");

export const PAID_ROUTES: RoutePrices = {
  "POST /generate": "$0.01",
  "POST /validate": "$0.002",
};

const DESCRIPTIONS: Record<string, string> = {
  "POST /generate": "Generate a conformant skill.md from a posted OpenAPI document",
  "POST /validate": "Validate a posted skill.md and return a report with per-finding fixes",
};

export const PRICE_TABLE = [
  { route: "POST /generate", price: "$0.01" },
  { route: "POST /validate", price: "$0.002" },
  { route: "GET /rules", price: "free" },
  { route: "GET /spec", price: "free" },
];

/**
 * Everything /generate and /validate can reject on, run before the paywall
 * settles so a bad request costs nothing. The parsed result is kept in
 * `res.locals` and the handlers reuse it.
 */
const precheckGenerate: RoutePrecheck = (req, res) => {
  const body = req.body as Record<string, unknown> | null;
  if (!body || typeof body !== "object") {
    return {
      status: 400,
      body: {
        error: "BAD_REQUEST",
        message: "POST the OpenAPI document as JSON, or { openapi: <doc>, options: {...} }",
      },
    };
  }
  const doc = (body.openapi && typeof body.openapi === "object" ? body.openapi : body) as Record<
    string,
    unknown
  >;
  const options = (body.options ?? {}) as Record<string, unknown>;
  if (!doc.paths || typeof doc.paths !== "object") {
    return {
      status: 400,
      body: {
        error: "NOT_AN_OPENAPI_DOCUMENT",
        message: "The posted JSON has no `paths` object: it does not look like an OpenAPI document.",
      },
    };
  }
  try {
    const result = openapiToSkillMd(doc, { rails: DEFAULT_RAILS, ...options });
    const report = validateSkillMd(result.skillMd);
    res.locals.generated = { result, report };
  } catch (err) {
    return { status: 400, body: { error: "GENERATE_FAILED", message: (err as Error).message } };
  }
  return null;
};

const precheckValidate: RoutePrecheck = (req, res) => {
  const raw =
    typeof req.body === "string"
      ? req.body
      : typeof (req.body as Record<string, unknown> | null)?.skillMd === "string"
        ? (req.body as Record<string, string>).skillMd
        : null;
  if (!raw || !raw.trim()) {
    return {
      status: 400,
      body: {
        error: "BAD_REQUEST",
        message: 'POST the file as text/markdown, or as JSON { "skillMd": "# my-service\\n..." }',
      },
    };
  }
  try {
    res.locals.report = validateSkillMd(raw);
  } catch (err) {
    return { status: 400, body: { error: "VALIDATE_FAILED", message: (err as Error).message } };
  }
  return null;
};

export const app = express();
app.disable("x-powered-by");
// Generated skill.md files and the OpenAPI documents they come from are big.
app.use(express.json({ limit: "2mb" }));
app.use(express.text({ type: ["text/markdown", "text/plain"], limit: "2mb" }));

// ---- free routes ----
app.get("/", (_req, res) => {
  res.json({
    name: "x402-skill-md",
    description:
      "The skill.md toolkit: generate and validate agent-discoverable skill files from OpenAPI specs",
    skillMdVersion: SKILL_MD_VERSION,
    docs: "https://nirholas.github.io/x402-skill-md/",
    spec: "https://nirholas.github.io/x402-skill-md/spec",
    library: "npm i x402-skill-md",
    cli: "npx x402-skill-md generate openapi.json",
    skill: "/skill.md",
    manifest: "/.well-known/x402",
    openapi: "/openapi.json",
    payment: {
      protocol: "x402",
      note: "Pay in USDC on Base or Solana — your client picks the rail.",
      rails: activeRails(),
    },
    endpoints: PRICE_TABLE,
  });
});

app.get("/health", (_req, res) =>
  res.json({ ok: true, uptime: process.uptime(), skillMdVersion: SKILL_MD_VERSION }),
);

/** The rule catalogue — free, so a client knows what it is being judged against. */
app.get("/rules", (_req, res) => {
  res.json({
    skillMdVersion: SKILL_MD_VERSION,
    count: Object.keys(RULES).length,
    rules: Object.values(RULES),
  });
});

/** The format specification itself, as Markdown. */
app.get("/spec", (_req, res) =>
  res.type("text/markdown").sendFile(path.join(ROOT, "docs", "spec.md")),
);

app.get("/.well-known/x402", (_req, res) =>
  res.type("application/json").sendFile(path.join(ROOT, "public", ".well-known", "x402")),
);
app.get("/skill.md", (_req, res) => res.type("text/markdown").sendFile(path.join(ROOT, "skill.md")));
app.get("/openapi.json", (_req, res) => res.sendFile(path.join(ROOT, "openapi.json")));
app.use(express.static(path.join(ROOT, "public")));

// ---- paywall: everything below this line costs USDC ----
app.use(
  paywall(PAID_ROUTES, {
    service: "x402-skill-md",
    descriptions: DESCRIPTIONS,
    schemas: ROUTE_SCHEMAS,
    prechecks: { "POST /generate": precheckGenerate, "POST /validate": precheckValidate },
  }),
);

/**
 * POST /generate — $0.01
 * Body: the OpenAPI document itself, or `{ openapi: <doc>, options: {...} }`.
 * The generated skill.md is returned in this response, together with the
 * validation report for it, so one call gives you a file you can ship.
 */
app.post("/generate", (_req, res) => {
  const { result, report } = res.locals.generated as {
    result: GenerateResult;
    report: ReturnType<typeof validateSkillMd>;
  };
  res.json({
    skillMdVersion: SKILL_MD_VERSION,
    skillMd: result.skillMd,
    service: result.service,
    warnings: result.warnings,
    validation: {
      valid: report.valid,
      score: report.score,
      summary: report.summary,
      findings: report.findings,
    },
    generatedAt: new Date().toISOString(),
    receipt: paymentReceipt(res),
  });
});

/**
 * POST /validate — $0.002
 * Body: raw markdown (`text/markdown`) or `{ skillMd: "..." }`.
 * Returns the full report: findings, fixes, score, and what was understood
 * about the service.
 */
app.post("/validate", (_req, res) => {
  const report = res.locals.report as ReturnType<typeof validateSkillMd>;
  res.json({ ...report, receipt: paymentReceipt(res) });
});
