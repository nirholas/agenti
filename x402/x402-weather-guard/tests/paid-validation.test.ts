import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";

/**
 * A paid request that the handler would reject with a 400 must never reach the
 * facilitator's /settle. The server runs as a child process against a local
 * facilitator that approves every payment and counts settlements.
 */

let facilitator: Server;
let child: ChildProcess;
let base = "";
let settled = 0;
let verified = 0;

const PAYMENT = Buffer.from(
  JSON.stringify({
    x402Version: 1,
    scheme: "exact",
    network: "base-sepolia",
    payload: {
      signature: `0x${"11".repeat(65)}`,
      authorization: {
        from: "0x1111111111111111111111111111111111111111",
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
  facilitator = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.url?.endsWith("/verify")) {
        verified++;
        res.end(JSON.stringify({ isValid: true, payer: "0x1111111111111111111111111111111111111111" }));
      } else if (req.url?.endsWith("/settle")) {
        settled++;
        res.end(
          JSON.stringify({
            success: true,
            network: "base-sepolia",
            transaction: `0x${"33".repeat(32)}`,
            payer: "0x1111111111111111111111111111111111111111",
          }),
        );
      } else {
        res.statusCode = 404;
        res.end("{}");
      }
    });
  });
  await new Promise<void>((r) => facilitator.listen(0, "127.0.0.1", r));
  const facilitatorPort = (facilitator.address() as AddressInfo).port;

  const port = 40000 + Math.floor(Math.random() * 20000);
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      FACILITATOR_URL: `http://127.0.0.1:${facilitatorPort}`,
      NETWORK: "base-sepolia",
      PAY_TO_ADDRESS: "0x40252CFDF8B20Ed757D61ff157719F33Ec332402",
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
});

async function paid(path: string, init: RequestInit = {}) {
  verified = 0;
  settled = 0;
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { "x-payment": PAYMENT, "content-type": "application/json", ...(init.headers ?? {}) },
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const post = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });

test("unpaid requests still get the 402 challenge, even with no parameters", async () => {
  const res = await fetch(`${base}/forecast`);
  assert.equal(res.status, 402);
  const body = (await res.json()) as { accepts: unknown[] };
  assert.ok(body.accepts.length > 0);
});

const bad: Array<[string, string, RequestInit, string]> = [
  ["forecast with latitude out of range", "/forecast?lat=999&lon=0", {}, "invalid_latitude"],
  ["forecast with no coordinates", "/forecast", {}, "invalid_latitude"],
  ["forecast with hours out of range", "/forecast?lat=1&lon=1&hours=0", {}, "invalid_hours"],
  ["forecast with an unparseable start", "/forecast?lat=1&lon=1&start=soon", {}, "invalid_start"],
  ["decision with longitude out of range", "/decision", post({ lat: 1, lon: 500 }), "invalid_longitude"],
  ["decision with an unknown activity", "/decision", post({ lat: 1, lon: 1, activity: "skydiving" }), "unknown_activity"],
  [
    "decision whose end is before its start",
    "/decision",
    post({ lat: 1, lon: 1, start: "2030-01-02T00:00:00Z", end: "2030-01-01T00:00:00Z" }),
    "invalid_window",
  ],
  [
    "decision with a non-numeric threshold",
    "/decision",
    post({ lat: 1, lon: 1, thresholds: { maxWindKph: "windy" } }),
    "invalid_thresholds",
  ],
  [
    "decision with a threshold that does not exist",
    "/decision",
    post({ lat: 1, lon: 1, thresholds: { maxSnowCm: 3 } }),
    "invalid_thresholds",
  ],
  ["decision with a non-numeric lookahead", "/decision", post({ lat: 1, lon: 1, lookaheadHours: "later" }), "invalid_lookahead"],
  [
    "decision window over 72 hours",
    "/decision",
    post({ lat: 1, lon: 1, start: "2030-01-01T00:00:00Z", end: "2030-01-09T00:00:00Z" }),
    "window_too_long",
  ],
];

for (const [name, path, init, code] of bad) {
  test(`a paid ${name} is answered 400 and never settled`, async () => {
    const { status, body } = await paid(path, init);
    assert.equal(status, 400);
    assert.equal(body.error, code);
    assert.equal(settled, 0, "the payment was settled for a request that could not be served");
  });
}

test("a valid paid request still settles", async () => {
  const { status } = await paid("/forecast?lat=47.6&lon=-122.3&hours=1");
  assert.equal(settled, 1);
  assert.ok(status === 200 || status === 502, `unexpected status ${status}`);
});
