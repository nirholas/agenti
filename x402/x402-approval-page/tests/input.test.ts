import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { call, REQUEST, start, type Harness } from "./helpers.js";

let h: Harness;
before(async () => {
  h = await start();
});
after(async () => {
  await h.close();
});

describe("POST /requests input", () => {
  it("a negative expiresInSeconds is a 400, not a request that is born expired", async () => {
    const r = await call(h, "POST", "/requests", { body: { ...REQUEST, expiresInSeconds: -60 } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, "INVALID_TTL");
  });

  it("a boolean amountUsd is not read as $1", async () => {
    const r = await call(h, "POST", "/requests", { body: { ...REQUEST, amountUsd: true } });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, "INVALID_AMOUNT");
  });

  it("a numeric string amount and a positive ttl still work", async () => {
    const r = await call(h, "POST", "/requests", { body: { ...REQUEST, amountUsd: "0.25", expiresInSeconds: 120 } });
    assert.equal(r.status, 201);
    assert.equal(r.json.amountUsd, 0.25);
    const seconds = (Date.parse(r.json.expiresAt) - Date.now()) / 1000;
    assert.ok(seconds > 100 && seconds <= 120);
  });

  it("no expiresInSeconds uses the one-hour default", async () => {
    const r = await call(h, "POST", "/requests", { body: REQUEST });
    const seconds = (Date.parse(r.json.expiresAt) - Date.now()) / 1000;
    assert.ok(seconds > 3500 && seconds <= 3600);
  });
});
