import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "x402-disputes-"));
process.env.ARBITER_KEY = "test-arbiter-key";
const service = await import("../src/service.js");

const CLAIMANT = "0x40252CFDF8B20Ed757D61ff157719F33Ec332402";

function validBody(amount: string) {
  return {
    claimant: CLAIMANT,
    respondent: { merchantId: "example.com" },
    disputedPayment: { transaction: "0xabc", network: "base-sepolia", amount },
    claimType: "not_delivered",
    statement: "never arrived",
  };
}

test("a full refund of a sub-cent x402 payment keeps its real amount", () => {
  const filed = service.openCase(validBody("$0.001"));
  const ruling = service.ruleOnCase(filed.caseId, "test-arbiter-key", { finding: "upheld", remedy: "full_refund" });
  assert.equal(ruling.refundInstruction.amount, "$0.001");
  assert.equal(ruling.refundInstruction.status, "instructed");
});

test("a partial refund is never rounded down to zero", () => {
  const filed = service.openCase(validBody("$0.001"));
  const ruling = service.ruleOnCase(filed.caseId, "test-arbiter-key", { finding: "partially_upheld", remedy: "partial_refund" });
  assert.equal(ruling.refundInstruction.amount, "$0.0005");
});

test("ordinary cent amounts keep two decimals", () => {
  const filed = service.openCase(validBody("$0.50"));
  const ruling = service.ruleOnCase(filed.caseId, "test-arbiter-key", { finding: "upheld", remedy: "full_refund" });
  assert.equal(ruling.refundInstruction.amount, "$0.50");
});

test("validateCaseInput rejects what openCase would reject, without filing anything", () => {
  const before = service.caseIndex().length;
  assert.throws(() => service.validateCaseInput({ ...validBody("$0.01"), claimant: "not-a-wallet" }), { code: "INVALID_WALLET" });
  assert.throws(() => service.validateCaseInput({ ...validBody("$0.01"), disputedPayment: {} }), { code: "MISSING_PAYMENT_TX" });
  assert.throws(() => service.validateCaseInput({ ...validBody("$0.01"), respondent: { merchantId: "!" } }), { code: "INVALID_MERCHANT_ID" });
  assert.doesNotThrow(() => service.validateCaseInput(validBody("$0.01")));
  assert.equal(service.caseIndex().length, before);
});

test("caseExists is true only for a filed case id", () => {
  const filed = service.openCase(validBody("$0.01"));
  assert.equal(service.caseExists(filed.caseId), true);
  assert.equal(service.caseExists("case_missing"), false);
});

test("problemWithNewCase reports the free 400 for a malformed case and null for a fileable one", () => {
  assert.equal(service.problemWithNewCase(validBody("$0.01")), null);
  assert.deepEqual(
    { status: 400, error: "MISSING_PAYMENT_TX" },
    pick(service.problemWithNewCase({ ...validBody("$0.01"), disputedPayment: {} })),
  );
  assert.deepEqual({ status: 400, error: "INVALID_WALLET" }, pick(service.problemWithNewCase({})));
  assert.deepEqual({ status: 400, error: "INVALID_WALLET" }, pick(service.problemWithNewCase(undefined)));
});

test("problemWithSnapshot is a 404 for an unknown case and null for a filed one", () => {
  const filed = service.openCase(validBody("$0.01"));
  assert.equal(service.problemWithSnapshot(filed.caseId), null);
  assert.deepEqual({ status: 404, error: "CASE_NOT_FOUND" }, pick(service.problemWithSnapshot("case_missing")));
});

function pick(problem: { status: number; error: string } | null) {
  return problem && { status: problem.status, error: problem.error };
}
