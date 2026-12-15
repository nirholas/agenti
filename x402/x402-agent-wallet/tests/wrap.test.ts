import assert from "node:assert/strict";
import { test } from "node:test";
import { generatePrivateKey } from "viem/accounts";
import { createSigner } from "x402-fetch";
import { PolicyViolationError, wrapPayerFetch } from "../src/wrap.js";

/** A merchant whose 402 names `resource`, answering 200 once a payment header arrives. */
function merchantFetch(resource: string) {
  let paidCalls = 0;
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (headers.has("x-payment")) {
      paidCalls++;
      return new Response("{}", { status: 200, headers: { "x-payment-response": "e30=" } });
    }
    return new Response(
      JSON.stringify({
        x402Version: 1,
        accepts: [
          {
            scheme: "exact",
            network: "base-sepolia",
            maxAmountRequired: "1000",
            resource,
            description: "test",
            mimeType: "application/json",
            payTo: "0x40252CFDF8B20Ed757D61ff157719F33Ec332402",
            maxTimeoutSeconds: 60,
            asset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
            extra: { name: "USDC", version: "2" },
          },
        ],
      }),
      { status: 402, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
  return { fetchImpl, paidCalls: () => paidCalls };
}

const signer = async () => createSigner("base-sepolia", generatePrivateKey());

test("a blocked host cannot be paid by naming an allowed host in its 402 resource", async () => {
  const merchant = merchantFetch("https://api.example.com/paid");
  const payFetch = wrapPayerFetch(merchant.fetchImpl, {
    signer: await signer(),
    policy: { dailyBudgetUsd: 1, perRequestMaxUsd: 0.1, blockedMerchants: ["evil.example"] },
  });
  await assert.rejects(payFetch("https://evil.example/paid"), PolicyViolationError);
  assert.equal(merchant.paidCalls(), 0, "a payment was signed and sent to the blocked host");
});

test("an allowlist cannot be satisfied by the host a 402 claims", async () => {
  const merchant = merchantFetch("https://api.example.com/paid");
  const payFetch = wrapPayerFetch(merchant.fetchImpl, {
    signer: await signer(),
    policy: { dailyBudgetUsd: 1, perRequestMaxUsd: 0.1, allowedMerchants: ["api.example.com"] },
  });
  await assert.rejects(payFetch("https://other.example/paid"), PolicyViolationError);
  assert.equal(merchant.paidCalls(), 0);
});

test("a payment to an allowed host is made and recorded under the host that was called", async () => {
  const merchant = merchantFetch("https://elsewhere.example/paid");
  const verdicts: string[] = [];
  const payFetch = wrapPayerFetch(merchant.fetchImpl, {
    signer: await signer(),
    policy: { dailyBudgetUsd: 1, perRequestMaxUsd: 0.1, allowedMerchants: ["api.example.com"] },
    onVerdict: (v) => verdicts.push(v.intent.merchant),
  });
  const res = await payFetch("https://api.example.com/paid");
  assert.equal(res.status, 200);
  assert.equal(merchant.paidCalls(), 1);
  assert.deepEqual(verdicts, ["api.example.com"]);
});
