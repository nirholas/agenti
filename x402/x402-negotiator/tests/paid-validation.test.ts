// A paid x402 route settles the payment before its handler runs. Anything the
// service can reject without the payment must therefore be rejected first, or the
// caller pays for an error. These tests count how many times the (local, in-test)
// facilitator was asked to settle.

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

let facilitator: Server;
let service: Server;
let base = "";
const calls = { verify: 0, settle: 0 };

const PAYER = "0x1111111111111111111111111111111111111111";

function paymentHeader(): string {
  const payload = {
    x402Version: 1,
    scheme: "exact",
    network: "base-sepolia",
    payload: {
      signature: `0x${"00".repeat(65)}`,
      authorization: {
        from: PAYER,
        to: "0x40252CFDF8B20Ed757D61ff157719F33Ec332402",
        value: "1000",
        validAfter: "0",
        validBefore: "99999999999",
        nonce: `0x${"00".repeat(32)}`,
      },
    },
  };
  return Buffer.from(JSON.stringify(payload)).toString("base64");
}

async function post(route: string, body: unknown, paid = true): Promise<{ status: number; json: any }> {
  const res = await fetch(`${base}${route}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(paid ? { "X-PAYMENT": paymentHeader() } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

const OFFER = {
  from: "agent:buyer-1",
  fromSide: "buyer",
  to: "agent:seller-9",
  item: "200 GPU-hours",
  quantity: 200,
  unitPriceUsd: 1.5,
};

before(async () => {
  facilitator = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.url === "/verify") {
        calls.verify += 1;
        res.end(JSON.stringify({ isValid: true, payer: PAYER }));
      } else if (req.url === "/settle") {
        calls.settle += 1;
        res.end(JSON.stringify({ success: true, transaction: "0xabc", network: "base-sepolia", payer: PAYER }));
      } else {
        res.statusCode = 404;
        res.end("{}");
      }
    });
  });
  await new Promise<void>((r) => facilitator.listen(0, "127.0.0.1", r));
  const fport = (facilitator.address() as AddressInfo).port;
  process.env.FACILITATOR_URL = `http://127.0.0.1:${fport}`;
  process.env.SOLANA_FACILITATOR_URL = `http://127.0.0.1:${fport}`;
  process.env.NETWORK = "base-sepolia";
  process.env.SIGNING_SECRET = "test-secret";
  // The store persists to ./data: keep the test's threads out of the repo.
  process.chdir(mkdtempSync(path.join(tmpdir(), "negotiator-test-")));

  const { app } = await import("../src/app.js");
  service = createServer(app);
  await new Promise<void>((r) => service.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
});

after(() => {
  facilitator.close();
  service.close();
});

function reset() {
  calls.verify = 0;
  calls.settle = 0;
}

describe("paid routes reject a bad request before settling", () => {
  it("an unpaid request still gets the 402 challenge", async () => {
    reset();
    const r = await post("/offers", {}, false);
    assert.equal(r.status, 402);
    assert.equal(calls.settle, 0);
  });

  it("POST /offers with an invalid body is a 400 and is not charged", async () => {
    reset();
    for (const body of [{}, { ...OFFER, fromSide: "middleman" }, { ...OFFER, unitPriceUsd: -3 }, { ...OFFER, quantity: 0 }]) {
      const r = await post("/offers", body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.ok(r.json.error);
    }
    assert.equal(calls.settle, 0, "no payment may settle for a rejected body");
    assert.equal(calls.verify, 0);
  });

  it("POST /offers with a valid body settles once and returns a signed offer", async () => {
    reset();
    const r = await post("/offers", OFFER);
    assert.equal(r.status, 200);
    assert.equal(r.json.instrument.payload.type, "offer");
    assert.equal(calls.settle, 1);
  });

  it("POST /counter/:id with an invalid body is a 400 and is not charged", async () => {
    const opened = await post("/offers", OFFER);
    reset();
    const id = opened.json.instrument.payload.instrumentId;
    const r = await post(`/counter/${id}`, { from: "agent:seller-9" });
    assert.equal(r.status, 400);
    assert.equal(calls.settle, 0);
  });

  it("POST /counter/:id for an unknown instrument is a 404 and is not charged", async () => {
    reset();
    const r = await post("/counter/off_doesnotexist", { from: "agent:seller-9", unitPriceUsd: 2 });
    assert.equal(r.status, 404);
    assert.equal(r.json.error, "instrument_not_found");
    assert.equal(calls.settle, 0, "nothing is delivered for an unknown instrument, so nothing may be charged");
  });

  it("a counter whose price rounds to nothing at USDC precision is a 400 and is not charged", async () => {
    const opened = await post("/offers", OFFER);
    reset();
    const r = await post(`/counter/${opened.json.instrument.payload.instrumentId}`, {
      from: "agent:seller-9",
      unitPriceUsd: 0.0000001,
    });
    assert.equal(r.status, 400);
    assert.equal(calls.settle, 0);
  });

  it("POST /accept/:id with no `from` is a 400 and is not charged", async () => {
    const opened = await post("/offers", OFFER);
    reset();
    const r = await post(`/accept/${opened.json.instrument.payload.instrumentId}`, {});
    assert.equal(r.status, 400);
    assert.equal(calls.settle, 0);
  });

  it("POST /accept/:id for an unknown instrument is a 404 and is not charged", async () => {
    reset();
    const r = await post("/accept/off_doesnotexist", { from: "agent:buyer-1" });
    assert.equal(r.status, 404);
    assert.equal(calls.settle, 0);
  });

  it("a move that is refused for the thread's state is still paid and returns a signed rejection", async () => {
    const opened = await post("/offers", OFFER);
    reset();
    const r = await post(`/counter/${opened.json.instrument.payload.instrumentId}`, {
      from: "agent:stranger",
      unitPriceUsd: 2,
    });
    assert.equal(r.status, 403);
    assert.equal(r.json.rejection.payload.type, "rejection");
    assert.equal(calls.settle, 1);
  });

  it("a valid counter and accept still go through and settle once each", async () => {
    const opened = await post("/offers", OFFER);
    const id = opened.json.instrument.payload.instrumentId;
    reset();
    const counter = await post(`/counter/${id}`, { from: "agent:seller-9", unitPriceUsd: 2 });
    assert.equal(counter.status, 200);
    assert.equal(calls.settle, 1);
    const agreed = await post(`/accept/${counter.json.instrument.payload.instrumentId}`, { from: "agent:buyer-1" });
    assert.equal(agreed.status, 200);
    assert.equal(agreed.json.agreement.payload.type, "agreement");
    assert.equal(calls.settle, 2);
  });
});
