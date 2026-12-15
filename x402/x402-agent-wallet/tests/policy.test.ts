import assert from "node:assert/strict";
import { test } from "node:test";
import { PolicyEngine } from "../src/policy.js";

const engine = () =>
  new PolicyEngine(
    { dailyBudgetUsd: 1, perRequestMaxUsd: 0.1, blockedMerchants: ["evil.example"] },
    { ephemeral: true },
  );

test("an allowed intent passes and a blocked merchant is denied", () => {
  const e = engine();
  assert.equal(e.check({ merchant: "api.example.com", amountUsd: 0.01 }).allowed, true);
  assert.equal(e.check({ merchant: "evil.example", amountUsd: 0.01 }).allowed, false);
});

for (const amountUsd of [-0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
  test(`recordSpend refuses ${amountUsd} instead of corrupting the budget`, () => {
    const e = engine();
    e.recordSpend({ merchant: "api.example.com", amountUsd: 0.4 });
    assert.throws(() => e.recordSpend({ merchant: "api.example.com", amountUsd: amountUsd }), /amountUsd/);
    assert.equal(e.spentTodayUsd(), 0.4);
  });
}
