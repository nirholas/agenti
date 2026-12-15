import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

/**
 * A paid /policy-check the handler would refuse with a 400 must never reach the
 * facilitator's /settle. The daemon runs as a child process against a local
 * facilitator that approves every payment and counts settlements.
 */

let facilitator: Server;
let child: ChildProcess;
let base = "";
let settled = 0;
let scratch = "";

const PAYER = "0x1111111111111111111111111111111111111111";
const PAYMENT = Buffer.from(
  JSON.stringify({
    x402Version: 1,
    scheme: "exact",
    network: "base-sepolia",
    payload: {
      signature: `0x${"11".repeat(65)}`,
      authorization: {
        from: PAYER,
        to: "0x40252CFDF8B20Ed757D61ff157719F33Ec332402",
        value: "1000",
        validAfter: "0",
        validBefore: "99999999999",
        nonce: `0x${"22".repeat(32)}`,
      },
    },
  }),
).toString("base64");

before(async () => {
  scratch = mkdtempSync(join(tmpdir(), "x402-agent-wallet-test-"));
  facilitator = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.url?.endsWith("/verify")) {
        res.end(JSON.stringify({ isValid: true, payer: PAYER }));
      } else if (req.url?.endsWith("/settle")) {
        settled++;
        res.end(
          JSON.stringify({ success: true, network: "base-sepolia", transaction: `0x${"33".repeat(32)}`, payer: PAYER }),
        );
      } else {
        res.statusCode = 404;
        res.end("{}");
      }
    });
  });
  await new Promise<void>((r) => facilitator.listen(0, "127.0.0.1", r));
  const facilitatorUrl = `http://127.0.0.1:${(facilitator.address() as AddressInfo).port}`;

  const port = 40000 + Math.floor(Math.random() * 20000);
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      FACILITATOR_URL: facilitatorUrl,
      SOLANA_FACILITATOR_URL: facilitatorUrl,
      NETWORK: "base-sepolia",
      PAY_TO_ADDRESS: "0x40252CFDF8B20Ed757D61ff157719F33Ec332402",
      LEDGER_FILE: join(scratch, "ledger.json"),
    },
    stdio: "ignore",
  });
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${base}/health`)).ok) return;
    } catch {
      // server not listening yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("server did not start");
});

after(async () => {
  child.kill();
  await new Promise<void>((r) => facilitator.close(() => r()));
  rmSync(scratch, { recursive: true, force: true });
});

async function paidCheck(body: unknown) {
  settled = 0;
  const res = await fetch(`${base}/policy-check`, {
    method: "POST",
    headers: { "x-payment": PAYMENT, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

test("an unpaid /policy-check with no body still gets the 402 challenge", async () => {
  const res = await fetch(`${base}/policy-check`, { method: "POST" });
  assert.equal(res.status, 402);
});

const bad: Array<[string, unknown]> = [
  ["no merchant", { amountUsd: 0.01 }],
  ["a non-string merchant", { merchant: 5, amountUsd: 0.01 }],
  ["an empty merchant", { merchant: "  ", amountUsd: 0.01 }],
  ["a string amount", { merchant: "api.example.com", amountUsd: "0.01" }],
  ["a negative amount", { merchant: "api.example.com", amountUsd: -1 }],
  ["an unknown rail", { merchant: "api.example.com", amountUsd: 0.01, rail: "bitcoin" }],
  ["a non-string network", { merchant: "api.example.com", amountUsd: 0.01, network: 7 }],
  ["a non-string approvalRef", { merchant: "api.example.com", amountUsd: 0.01, approvalRef: { ok: true } }],
];

for (const [name, body] of bad) {
  test(`a paid /policy-check with ${name} is answered 400 and never settled`, async () => {
    const { status, body: out } = await paidCheck(body);
    assert.equal(status, 400);
    assert.equal(out.error, "BAD_REQUEST");
    assert.equal(settled, 0, "the payment was settled for a request that could not be served");
  });
}

test("a valid paid /policy-check settles and returns a signed verdict", async () => {
  const { status, body } = await paidCheck({ merchant: "api.example.com", amountUsd: 0.01 });
  assert.equal(status, 200);
  assert.equal(settled, 1);
  assert.equal(body.verdict.payload.allowed, true);
  assert.equal(body.verdict.algorithm, "HMAC-SHA256");
});

test("a denied verdict is still a paid 200", async () => {
  const { status, body } = await paidCheck({ merchant: "evil.example", amountUsd: 0.01 });
  assert.equal(status, 200);
  assert.equal(settled, 1);
  assert.equal(body.verdict.payload.allowed, false);
});
