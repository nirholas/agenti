/**
 * Gateway idempotency tests (issue #3).
 *
 * A real Express app runs the real middleware against a stubbed facilitator, to
 * prove that one payment authorization buys exactly one execution of one route:
 * retries get the original result without re-running the handler, concurrent
 * duplicates never reach settlement twice, a payment cannot be moved to another
 * route, and an unanswered settlement is reported as unknown, not as a failure.
 */

import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

vi.mock("../../src/gateway/helpers.js", () => ({
  getPriceForRoute: vi.fn((route: string) => ({ price: "$0.01", route })),
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true }),
  trackRequest: vi.fn().mockResolvedValue(undefined),
}));

import { x402Middleware } from "../../src/gateway/middleware.js";
import type { X402Config } from "../../src/types/config.js";

const WALLET = "0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb1";
const FACILITATOR = "https://facilitator.example.test";
const realFetch = globalThis.fetch;

const config = {
  name: "test-api",
  version: "1.0.0",
  type: "express-api",
  payment: { wallet: WALLET, network: "eip155:8453", token: "USDC", facilitator: FACILITATOR },
  pricing: { default: "$0.01" },
} as unknown as X402Config;

function header(nonce: string): string {
  return Buffer.from(
    JSON.stringify({
      chainId: 8453,
      asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      authorization: {
        from: "0x1111111111111111111111111111111111111111",
        to: WALLET,
        value: "10000",
        validAfter: "0",
        validBefore: "99999999999",
        nonce,
      },
      signature: "0xsig",
    }),
  ).toString("base64");
}

function reply(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
}

describe("x402 gateway idempotency", () => {
  let facilitator: Mock;
  let handler: Mock;
  let server: Server;
  let base: string;
  let settleGate: Promise<void> | undefined;

  beforeEach(async () => {
    settleGate = undefined;
    facilitator = vi.fn(async (url: string) => {
      if (url.endsWith("/verify")) return reply({ isValid: true, payer: "0x1111111111111111111111111111111111111111" });
      if (settleGate) await settleGate;
      return reply({ success: true, transaction: "0xtx" });
    });
    vi.stubGlobal("fetch", (input: any, init?: any) =>
      String(input).startsWith(FACILITATOR) ? facilitator(String(input), init) : realFetch(input, init),
    );

    let executions = 0;
    handler = vi.fn((req: express.Request, res: express.Response) => {
      executions += 1;
      res.json({ execution: executions, echo: req.body?.q ?? null });
    });
    const app = express();
    app.use(express.json());
    app.use(x402Middleware({ config }));
    app.post("/api/a", handler);
    app.post("/api/b", handler);
    server = app.listen(0);
    await new Promise<void>((r) => server.once("listening", () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await new Promise<void>((r) => server.close(() => r()));
  });

  const call = (path: string, payment: string, q = "x") =>
    realFetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-payment": payment },
      body: JSON.stringify({ q }),
    });
  const settles = () => facilitator.mock.calls.filter(([u]) => String(u).endsWith("/settle")).length;

  it("answers a retry of the same payment with the original result and does not re-execute", async () => {
    const first = await call("/api/a", header("0x01"), "first");
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ execution: 1, echo: "first" });

    const retry = await call("/api/a", header("0x01"), "mutated body");
    expect(retry.status).toBe(200);
    expect(retry.headers.get("x-payment-replay")).toBe("original");
    expect(await retry.json()).toEqual({ execution: 1, echo: "first" });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(settles()).toBe(1);
  });

  it("refuses to let a payment that bought one route buy another", async () => {
    expect((await call("/api/a", header("0x02"))).status).toBe(200);

    const other = await call("/api/b", header("0x02"));
    expect(other.status).toBe(402);
    expect(await other.json()).toMatchObject({ error: "payment_already_used" });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("lets only one of two concurrent duplicates reach settlement", async () => {
    let open!: () => void;
    settleGate = new Promise<void>((r) => (open = r));

    const firstP = call("/api/a", header("0x03"));
    await vi.waitFor(() => expect(settles()).toBe(1));
    const duplicate = await call("/api/a", header("0x03"));
    expect(duplicate.status).toBe(409);
    expect(duplicate.headers.get("retry-after")).toBe("1");
    expect(await duplicate.json()).toMatchObject({ error: "payment_in_progress" });

    open();
    expect((await firstP).status).toBe(200);
    expect(settles()).toBe(1);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("reports an unanswered settlement as unknown and lets the client retry", async () => {
    facilitator.mockImplementationOnce(async () => reply({ isValid: true }));
    facilitator.mockImplementationOnce(async () => {
      throw new TypeError("fetch failed");
    });

    const unknown = await call("/api/a", header("0x04"));
    expect(unknown.status).toBe(502);
    expect(await unknown.json()).toMatchObject({ error: "settlement_state_unknown", retryable: true });
    expect(handler).not.toHaveBeenCalled();

    const retry = await call("/api/a", header("0x04"));
    expect(retry.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe("x402 gateway idempotency after the facilitator marks the payment spent", () => {
  let server: Server;
  let base: string;
  let handler: Mock;
  let settled: Set<string>;

  beforeEach(async () => {
    settled = new Set();
    vi.stubGlobal("fetch", async (input: any, init?: any) => {
      const url = String(input);
      if (!url.startsWith(FACILITATOR)) return realFetch(input, init);
      const nonce = JSON.parse(init.body).paymentPayload.authorization.nonce;
      if (url.endsWith("/verify")) {
        return settled.has(nonce) ? reply({ isValid: false, invalidReason: "Authorization already settled" }, 400) : reply({ isValid: true });
      }
      settled.add(nonce);
      return reply({ success: true, transaction: "0xtx" });
    });
    handler = vi.fn((_req: express.Request, res: express.Response) => res.json({ secret: "paid result" }));
    const app = express();
    app.use(x402Middleware({ config }));
    app.get("/api/a", handler);
    server = app.listen(0);
    await new Promise<void>((r) => server.once("listening", () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("still returns the original result to a retry of the identical header", async () => {
    const h = header("0x10");
    expect((await realFetch(`${base}/api/a`, { headers: { "x-payment": h } })).status).toBe(200);
    const retry = await realFetch(`${base}/api/a`, { headers: { "x-payment": h } });
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ secret: "paid result" });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("does not hand the cached result to a different header that reuses the nonce", async () => {
    expect((await realFetch(`${base}/api/a`, { headers: { "x-payment": header("0x11") } })).status).toBe(200);
    const forged = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(header("0x11"), "base64").toString()), signature: "0xforged" }),
    ).toString("base64");
    const res = await realFetch(`${base}/api/a`, { headers: { "x-payment": forged } });
    expect(res.status).toBe(402);
    expect(await res.text()).not.toContain("paid result");
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
