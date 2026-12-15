import { describe, expect, it } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createWalletClient, http, publicActions } from "viem";
import { createRobinhoodPayer, robinhoodChain, USDG_ADDRESS } from "../src/index.js";

const PAYEE = "0x1111111111111111111111111111111111111111";

function quote(amountAtomic: string): Response {
  const required = {
    x402Version: 2,
    resource: { url: "https://seller.example/data" },
    accepts: [
      {
        scheme: "exact",
        network: "eip155:4663",
        asset: USDG_ADDRESS,
        amount: amountAtomic,
        payTo: PAYEE,
        maxTimeoutSeconds: 60,
        extra: { assetTransferMethod: "permit2" },
      },
    ],
  };
  return new Response("{}", {
    status: 402,
    headers: { "PAYMENT-REQUIRED": Buffer.from(JSON.stringify(required)).toString("base64") },
  });
}

function setup(options?: Parameters<typeof createRobinhoodPayer>[1]) {
  const account = privateKeyToAccount(generatePrivateKey());
  const wallet = createWalletClient({ account, chain: robinhoodChain, transport: http("http://127.0.0.1:1") }).extend(publicActions);
  const seen: string[] = [];
  const sellerFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(input instanceof Request ? input.headers : init?.headers);
    seen.push(headers.has("PAYMENT-SIGNATURE") ? "paid" : "unpaid");
    return quote("5000000");
  }) as typeof fetch;
  return { pay: createRobinhoodPayer(wallet as never, { ...options, fetch: sellerFetch }), seen };
}

describe("createRobinhoodPayer spend cap", () => {
  it("refuses a quote above the documented $1 default cap without signing", async () => {
    const { pay, seen } = setup();
    await expect(pay("https://seller.example/data")).rejects.toThrow(/spendControls.*maxAmountPerPayment/);
    expect(seen).toEqual(["unpaid"]);
  });

  it("applies an explicit cap", async () => {
    const { pay, seen } = setup({ maxAmountPerPayment: "1000" });
    await expect(pay("https://seller.example/data")).rejects.toThrow(/spendControls.*maxAmountPerPayment/);
    expect(seen).toEqual(["unpaid"]);
  });

  it("lets a caller remove the cap with false", async () => {
    const { pay, seen } = setup({ maxAmountPerPayment: false });
    const res = await pay("https://seller.example/data");
    expect(res.status).toBe(402);
    expect(seen).toEqual(["unpaid", "paid"]);
  });

  it("pays a quote that is within the cap", async () => {
    const { pay, seen } = setup({ maxAmountPerPayment: "5000000" });
    await pay("https://seller.example/data");
    expect(seen).toEqual(["unpaid", "paid"]);
  });
});
