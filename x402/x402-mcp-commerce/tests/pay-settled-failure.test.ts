import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { generatePrivateKey } from "viem/accounts";

// A real local upstream that behaves like a suite service: 402 first, then it
// settles the payment and only afterwards finds it cannot serve the request.
const paid: string[] = [];
const upstream = createServer((req, res) => {
  const requirement = {
    scheme: "exact",
    network: "base-sepolia",
    maxAmountRequired: "10000",
    resource: `http://${req.headers.host}${req.url}`,
    description: "test item",
    mimeType: "application/json",
    payTo: "0x40252CFDF8B20Ed757D61ff157719F33Ec332402",
    maxTimeoutSeconds: 120,
    asset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    extra: { name: "USDC", version: "2" },
  };
  if (!req.headers["x-payment"]) {
    res.writeHead(402, { "content-type": "application/json" });
    res.end(JSON.stringify({ x402Version: 1, error: "X-PAYMENT header is required", accepts: [requirement] }));
    return;
  }
  paid.push(String(req.url));
  const receipt = { success: true, network: "base-sepolia", transaction: "0xsettled", payer: "0xpayer" };
  res.writeHead(404, {
    "content-type": "application/json",
    "x-payment-response": Buffer.from(JSON.stringify(receipt)).toString("base64"),
  });
  res.end(JSON.stringify({ error: "SKU_NOT_FOUND" }));
});
await new Promise<void>((ok) => upstream.listen(0, "127.0.0.1", ok));
const baseUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
after(() => upstream.close());

const dir = mkdtempSync(join(tmpdir(), "x402-mcp-commerce-"));
const registry = join(dir, "tools.json");
writeFileSync(
  registry,
  JSON.stringify({
    defaults: { rail: "evm", timeoutMs: 10000 },
    tools: [
      {
        name: "buy_item",
        description: "test",
        upstream: "test-upstream",
        baseUrl,
        method: "GET",
        path: "/buy/{sku}",
        price: "$0.01",
        input: { sku: { type: "string", required: true } },
      },
    ],
  }),
);
process.env.X402_TOOLS_CONFIG = registry;
process.env.PRIVATE_KEY = generatePrivateKey(); // throwaway key, signs offline, holds nothing
process.env.MAX_SESSION_USD = "1";

const { getTool } = await import("../src/config.js");
const { callTool } = await import("../src/pay.js");
const { report } = await import("../src/wallet.js");

test("a payment that settled but whose request then failed still counts against the caps and the ledger", async () => {
  const tool = getTool("buy_item")!;
  await assert.rejects(callTool(tool, { sku: "missing" }), (e: Error & { code?: string; status?: number }) => {
    assert.equal(e.status, 404);
    assert.match(e.message, /settled/i);
    return true;
  });
  assert.equal(paid.length, 1, "the upstream was paid exactly once");
  const state = report();
  assert.equal(state.spent.usd, 0.01);
  assert.equal(state.spent.calls, 1);
  assert.equal(state.ledger[0].transaction, "0xsettled");
});
