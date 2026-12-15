import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { activeRails, paymentReceipt, paywall, type RoutePrecheck } from "./payments.js";
import { ROUTE_SCHEMAS } from "./schemas.js";
import {
  ThreadStore,
  acceptOffer,
  counterOffer,
  openOffer,
  priceTooSmall,
  validateAccept,
  validateCounter,
  validateOffer,
  verifyChain,
} from "./service.js";
import { verify } from "./sign.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "..", "public");

export const PRICES: Record<string, string> = {
  "POST /offers": "$0.001",
  "POST /counter/:offerId": "$0.001",
  "POST /accept/:offerId": "$0.001",
};

const DESCRIPTIONS: Record<string, string> = {
  "POST /offers": "Open a negotiation; returns a signed offer instrument",
  "POST /counter/:offerId": "Counter the latest instrument; returns a signed counter with concession analysis",
  "POST /accept/:offerId": "Accept the counterparty's position; returns a signed agreement with settlement terms",
};

export const rails = activeRails();
export const store = new ThreadStore();

export const app = express();
app.use(express.json({ limit: "256kb" }));
const OFFER_HINT =
  'POST body: {"from":"agent:buyer-1","fromSide":"buyer","to":"agent:seller-9","item":"200 GPU-hours (A100)","quantity":200,"unitPriceUsd":1.85,"terms":{"delivery":"within 7 days","validUntil":"2026-08-10T00:00:00Z"}}';
const COUNTER_HINT = 'POST body: {"from":"agent:seller-9","unitPriceUsd":2.10,"terms":{"notes":"best I can do at this volume"}}';
const ACCEPT_HINT = 'POST body: {"from":"agent:buyer-1","settleWithinHours":24,"notes":"invoice to ops@example.com"}';

/** The instrument id in `/counter/:offerId` or `/accept/:offerId`. */
function instrumentIdOf(req: express.Request): string {
  const segment = req.path.split("/")[2] ?? "";
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

// The paywall settles before a handler runs, so everything that can be refused
// without the payment is refused here first. Moves refused for the thread's state
// (not a party, not your turn, stale, closed) stay in the handlers on purpose:
// they return a signed rejection, which is something the caller can use.
const PRECHECKS: Record<string, RoutePrecheck> = {
  "POST /offers": (req) => {
    const { error } = validateOffer(req.body);
    return error ? { status: 400, body: { error, hint: OFFER_HINT } } : null;
  },
  "POST /counter/:offerId": (req) => {
    const { error, input } = validateCounter(req.body);
    if (error || !input) return { status: 400, body: { error, hint: COUNTER_HINT } };
    const found = store.findInstrument(instrumentIdOf(req));
    if (!found) return { status: 404, body: { error: "instrument_not_found" } };
    const tooSmall = priceTooSmall(input.unitPriceUsd, found.thread.quantity);
    return tooSmall ? { status: 400, body: { error: tooSmall, hint: COUNTER_HINT } } : null;
  },
  "POST /accept/:offerId": (req) => {
    const { error } = validateAccept(req.body);
    if (error) return { status: 400, body: { error, hint: ACCEPT_HINT } };
    return store.findInstrument(instrumentIdOf(req)) ? null : { status: 404, body: { error: "instrument_not_found" } };
  },
};

app.use(
  paywall(PRICES, { service: "x402-negotiator", descriptions: DESCRIPTIONS, schemas: ROUTE_SCHEMAS, prechecks: PRECHECKS }),
);

function links(req: express.Request, threadId: string, instrumentId: string) {
  const base = (process.env.PUBLIC_BASE_URL ?? `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");
  return {
    thread: `${base}/threads/${threadId}`,
    counter: `${base}/counter/${instrumentId}`,
    accept: `${base}/accept/${instrumentId}`,
  };
}

// ---------- paid routes ----------

app.post("/offers", (req, res) => {
  const { error, input } = validateOffer(req.body);
  if (error || !input) {
    res.status(400).json({
      error,
      hint: OFFER_HINT,
    });
    return;
  }
  const { thread, instrument } = openOffer(store, input);
  res.status(200).json({
    instrument,
    thread: { threadId: thread.threadId, status: thread.status, parties: thread.parties, seq: instrument.payload.seq },
    links: links(req, thread.threadId, instrument.payload.instrumentId),
    payment: paymentReceipt(res),
  });
});

app.post("/counter/:offerId", (req, res) => {
  const { error, input } = validateCounter(req.body);
  if (error || !input) {
    res.status(400).json({
      error,
      hint: COUNTER_HINT,
    });
    return;
  }
  const result = counterOffer(store, req.params.offerId, input);
  if (!result.ok) {
    // Payment already settled — return the signed rejection instrument, not a bare error.
    res.status(result.status).json({
      error: result.error,
      rejection: result.instrument,
      payment: paymentReceipt(res),
    });
    return;
  }
  res.status(200).json({
    instrument: result.instrument,
    thread: {
      threadId: result.thread.threadId,
      status: result.thread.status,
      parties: result.thread.parties,
      seq: result.instrument.payload.seq,
    },
    links: links(req, result.thread.threadId, result.instrument.payload.instrumentId),
    payment: paymentReceipt(res),
  });
});

app.post("/accept/:offerId", (req, res) => {
  const { error, input } = validateAccept(req.body);
  if (error || !input) {
    res.status(400).json({
      error,
      hint: ACCEPT_HINT,
    });
    return;
  }
  const result = acceptOffer(store, req.params.offerId, input);
  if (!result.ok) {
    res.status(result.status).json({
      error: result.error,
      rejection: result.instrument,
      payment: paymentReceipt(res),
    });
    return;
  }
  res.status(200).json({
    agreement: result.instrument,
    settlement: result.instrument.payload.settlement,
    thread: {
      threadId: result.thread.threadId,
      status: result.thread.status,
      parties: result.thread.parties,
      seq: result.instrument.payload.seq,
    },
    chain: result.thread.chain,
    payment: paymentReceipt(res),
  });
});

// ---------- free routes ----------

app.get("/threads/:threadId", (req, res) => {
  const thread = store.get(req.params.threadId);
  if (!thread) {
    res.status(404).json({ error: "thread_not_found" });
    return;
  }
  res.json({ thread, chainCheck: verifyChain(thread.chain) });
});

app.post("/verify", (req, res) => {
  const { payload, signature } = req.body ?? {};
  if (payload === undefined || typeof signature !== "string") {
    res.status(400).json({ error: "body must be {payload, signature}" });
    return;
  }
  res.json({ valid: verify({ payload, signature }) });
});

/** Verify a whole chain of instruments you already hold — no server state consulted. */
app.post("/verify-chain", (req, res) => {
  const chain = Array.isArray(req.body) ? req.body : req.body?.chain;
  if (!Array.isArray(chain)) {
    res.status(400).json({
      error: "body must be an array of signed instruments, or {chain: [...]}",
    });
    return;
  }
  res.json(verifyChain(chain));
});

app.get("/healthz", (_req, res) => {
  res.json({
    ok: true,
    service: "x402-negotiator",
    rails: rails.map((r) => ({ rail: r.rail, network: r.network })),
    threads: store.list().length,
  });
});

app.get("/.well-known/x402", (_req, res) => {
  res.type("application/json");
  res.sendFile(path.join(PUBLIC_DIR, ".well-known", "x402"));
});

// Agent-facing skill file lives at the repo root; serve it alongside the manifest.
app.get("/skill.md", (_req, res) => {
  res.type("text/markdown");
  res.sendFile(path.resolve(__dirname, "..", "skill.md"));
});

app.use(express.static(PUBLIC_DIR));
