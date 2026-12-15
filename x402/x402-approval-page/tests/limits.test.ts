import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { call, REQUEST, start, type Harness } from "./helpers.js";

let h: Harness;
before(async () => {
  // A typo in the environment must not switch the approval ceiling off.
  h = await start({ MAX_APPROVAL_USD: "one hundred" });
});
after(async () => {
  await h.close();
});

describe("MAX_APPROVAL_USD", () => {
  it("an unparseable value keeps the $100 ceiling", async () => {
    const r = await call(h, "POST", "/requests", { body: { ...REQUEST, amountUsd: 5000 } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, "AMOUNT_TOO_LARGE");
  });

  it("an amount under the ceiling is still accepted", async () => {
    const r = await call(h, "POST", "/requests", { body: { ...REQUEST, amountUsd: 99 } });
    assert.equal(r.status, 201);
  });
});
