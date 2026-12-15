import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { call, REQUEST, start, type Harness } from "./helpers.js";

let h: Harness;
before(async () => {
  h = await start({ DEFAULT_TTL_SECONDS: "an hour" });
});
after(async () => {
  await h.close();
});

describe("DEFAULT_TTL_SECONDS", () => {
  it("an unparseable value falls back to one hour instead of crashing request creation", async () => {
    const r = await call(h, "POST", "/requests", { body: REQUEST });
    assert.equal(r.status, 201);
    const seconds = (Date.parse(r.json.expiresAt) - Date.now()) / 1000;
    assert.ok(seconds > 3500 && seconds <= 3600, `expected about an hour, got ${seconds}s`);
  });
});
