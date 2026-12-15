import assert from "node:assert/strict";
import { test } from "node:test";

process.env.MAX_PER_CALL_USD = "0.05";
process.env.MAX_SESSION_USD = "0.015";
process.env.MAX_CALLS = "2";
const wallet = await import("../src/wallet.js");

test("two calls in flight cannot both pass a session cap that only has room for one", () => {
  const first = wallet.assertWithinCaps("book_table", 0.01);
  assert.throws(() => wallet.assertWithinCaps("book_table", 0.01), { code: "SESSION_CAP" });
  first.release();
  const retry = wallet.assertWithinCaps("book_table", 0.01);
  retry.release();
});

test("calls in flight count against MAX_CALLS", () => {
  const a = wallet.assertWithinCaps("check_weather", 0.001);
  const b = wallet.assertWithinCaps("check_weather", 0.001);
  assert.throws(() => wallet.assertWithinCaps("check_weather", 0.001), { code: "CALL_CAP" });
  a.release();
  b.release();
});

test("release is idempotent and a recorded payment replaces its hold", () => {
  const hold = wallet.assertWithinCaps("check_weather", 0.01);
  hold.release();
  hold.release();
  wallet.record({
    at: new Date().toISOString(),
    tool: "check_weather",
    upstream: "x402-weather-guard",
    resource: "http://localhost/forecast",
    rail: "evm",
    network: "base-sepolia",
    amountUsd: 0.01,
    transaction: "0xabc",
    payer: null,
  });
  assert.equal(wallet.report().spent.usd, 0.01);
  assert.throws(() => wallet.assertWithinCaps("check_weather", 0.01), { code: "SESSION_CAP" });
});
