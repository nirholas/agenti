// Run with: npm test (Node's built-in runner; no network, fetch is stubbed).
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";

process.env.EBAY_OAUTH_TOKEN = "test-token";
const { ebayGetItem, ebaySearch } = await import("../src/ebay.ts");

const realFetch = globalThis.fetch;
let calls: string[] = [];

function stub(status: number, body: unknown) {
  globalThis.fetch = (async (url: string | URL) => {
    calls.push(String(url));
    return new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

beforeEach(() => {
  calls = [];
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("ebayGetItem reports an item eBay does not know as status 404, not a generic upstream failure", async () => {
  stub(404, { errors: [{ errorId: 11001, message: "The item was not found." }] });
  await assert.rejects(
    () => ebayGetItem("v1|000000000000|0"),
    (err: Error & { status?: number }) => err.status === 404,
  );
  assert.match(calls[0], /\/buy\/browse\/v1\/item\/v1%7C000000000000%7C0$/);
});

test("ebayGetItem leaves other upstream failures without a 404 status", async () => {
  stub(500, "boom");
  await assert.rejects(
    () => ebayGetItem("v1|1|0"),
    (err: Error & { status?: number }) => err.status === undefined,
  );
});

test("ebaySearch maps a Browse item summary and treats a missing shipping option as free shipping", async () => {
  stub(200, {
    itemSummaries: [
      {
        itemId: "v1|1|0",
        title: "Thing",
        price: { value: "10.50", currency: "USD" },
        buyingOptions: ["AUCTION"],
        itemLocation: { city: "Austin", stateOrProvince: "TX" },
      },
    ],
  });
  const [item] = await ebaySearch("thing", 5);
  assert.equal(item.price.value, 10.5);
  assert.equal(item.buyingOption, "AUCTION");
  assert.equal(item.shipping.cost, 0);
  assert.equal(item.shipping.type, "FREE");
  assert.equal(item.location, "Austin, TX");
  assert.match(calls[0], /limit=5/);
});
