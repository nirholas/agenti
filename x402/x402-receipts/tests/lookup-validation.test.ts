import assert from "node:assert/strict";
import { test } from "node:test";
import { InvalidNetworkError, UnrecognizedIdentifierError, validateLookup } from "../src/chain.js";

const EVM_HASH = `0x${"ab".repeat(32)}`;
const SOL_SIG = "5".repeat(88);

test("a well-formed Base hash and Solana signature pass without a network", () => {
  assert.doesNotThrow(() => validateLookup(EVM_HASH));
  assert.doesNotThrow(() => validateLookup(SOL_SIG));
});

test("an identifier that is neither a hash nor a signature is rejected before any RPC call", () => {
  assert.throws(() => validateLookup("not-a-transaction"), UnrecognizedIdentifierError);
});

test("an unknown network name is rejected instead of silently reading Base", () => {
  assert.throws(() => validateLookup(EVM_HASH, "ethereum"), InvalidNetworkError);
});

test("a Base hash is rejected for a Solana network and the reverse", () => {
  assert.throws(() => validateLookup(EVM_HASH, "solana"), UnrecognizedIdentifierError);
  assert.throws(() => validateLookup(SOL_SIG, "base"), UnrecognizedIdentifierError);
});

test("an explicit network that matches the identifier passes", () => {
  assert.doesNotThrow(() => validateLookup(EVM_HASH, "base-sepolia"));
  assert.doesNotThrow(() => validateLookup(SOL_SIG, "solana-devnet"));
});
