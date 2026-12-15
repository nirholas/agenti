// Run with: npm test (Node's built-in runner; no network, no wallet, no facilitator).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "gift-agent-test-"));
process.env.SIGNING_SECRET = "test-secret";
const { claimVoucher, createVoucher, FEE, money, resolveGiftAmount } = await import("../src/service.ts");
const { verify } = await import("../src/sign.ts");

const EVM = "0x40252CFDF8B20Ed757D61ff157719F33Ec332402";
const SOL = "WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW";
const cents = (s: string) => Math.round(Number(s.replace("$", "")) * 100);

test("a gift amount is clamped to the minimum, the maximum and the default", () => {
  assert.equal(resolveGiftAmount(undefined), 0.1);
  assert.equal(resolveGiftAmount("abc"), 0.1);
  assert.equal(resolveGiftAmount("$0.5"), 0.5);
  assert.equal(resolveGiftAmount(0.001), 0.01);
  assert.equal(resolveGiftAmount(1000), 5);
});

test("a fractional-cent amount is rounded to whole cents so the quoted price, budget and fee always add up", () => {
  for (const raw of [0.015, 0.045, 0.065, 0.155, 0.185, 1.005, 2.345]) {
    const amount = resolveGiftAmount(raw);
    const budget = cents(money(amount));
    const total = cents(money(amount + FEE));
    assert.equal(budget + cents(money(FEE)), total, `amount ${raw}: budget ${budget} + fee != total ${total}`);
  }
});

test("a voucher carries a verifiable signature and its totals add up", () => {
  const v = createVoucher(resolveGiftAmount(0.015), {});
  assert.equal(verify(v as unknown as Record<string, unknown>), true);
  assert.equal(cents(v.taskBudget) + cents(v.feePaid), cents(v.totalPaid));
});

test("claiming works once, then reports ALREADY_CLAIMED, and the claim code never leaks into the result", () => {
  const v = createVoucher(0.25, { recipient: EVM });
  const { voucher, credit } = claimVoucher(v.claimCode.toLowerCase(), EVM.toLowerCase());
  assert.equal("claimCode" in voucher, false);
  assert.equal(voucher.status, "claimed");
  assert.equal(credit.claimedBy.rail, "evm");
  assert.equal(verify(credit as unknown as Record<string, unknown>), true);
  assert.throws(() => claimVoucher(v.claimCode, EVM), { code: "ALREADY_CLAIMED", statusCode: 409 });
});

test("a voucher bound to one wallet refuses another wallet, including one on the other rail", () => {
  const v = createVoucher(0.25, { recipient: SOL });
  assert.throws(() => claimVoucher(v.claimCode, EVM), { code: "WRONG_RECIPIENT", statusCode: 403 });
  assert.equal(claimVoucher(v.claimCode, SOL).credit.claimedBy.rail, "solana");
});
