import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { resolveTransaction } from "../src/chain.js";

// A real version 1 mainnet transaction (slot 458986187), recorded from getTransaction with jsonParsed encoding.
const SIGNATURE = "4nh2hRWKbWLdzJijZWgZv3Fgmh1bMrBUho5fWJFGJYAZkv7d9x3Yz2qMhAG5o2i6Qfd9AeRakKC88aqwtvg5Mr8H";
const RECORDED = JSON.parse(readFileSync(new URL("./fixtures/solana-version-1-transaction.json", import.meta.url), "utf8"));

// Answers like a mainnet node: a client that only accepts version 0 gets error -32015 for this transaction.
const rpc = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    const { id, params } = JSON.parse(body);
    const accepts = params?.[1]?.maxSupportedTransactionVersion ?? -1;
    const answer = accepts >= 1
      ? { jsonrpc: "2.0", id, result: RECORDED }
      : { jsonrpc: "2.0", id, error: { code: -32015, message: "Transaction version (1) is not supported by the requesting client. Please try the request again with the following configuration parameter: \"maxSupportedTransactionVersion\": 1" } };
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(answer));
  });
});
let url = "";
before(async () => {
  await new Promise<void>((done) => rpc.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${(rpc.address() as AddressInfo).port}`;
});
after(() => rpc.close());

test("a version 1 Solana transaction is read, not reported as not found", async () => {
  const receipt = await resolveTransaction(SIGNATURE, { network: "solana", solanaRpcUrl: url });
  assert.equal(receipt.transaction, SIGNATURE);
  assert.equal(receipt.status, "success");
});
