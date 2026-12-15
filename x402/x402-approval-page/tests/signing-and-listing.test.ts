import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { call, REQUEST, start, type Harness } from "./helpers.js";

let h: Harness;
before(async () => {
  // An empty value is what `cp .env.example .env` produces for SIGNING_SECRET.
  h = await start({ SIGNING_SECRET: "" });
});
after(async () => {
  await h.close();
});

describe("signing", () => {
  it("an empty SIGNING_SECRET is treated as unset, never as an empty HMAC key", async () => {
    const created = await call(h, "POST", "/requests", { body: REQUEST });
    const { signature, ...rest } = created.json;
    const links = rest.links;
    const agentToken = rest.agentToken;
    delete rest.links;
    delete rest.agentToken;
    void links;
    void agentToken;
    const canonical = JSON.stringify(Object.fromEntries(Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1))));
    const emptyKeySignature = createHmac("sha256", "").update(canonical).digest("hex");
    assert.notEqual(signature, emptyKeySignature);
  });
});

describe("free listing", () => {
  it("GET /requests does not hand out the grant token the paid poll sells", async () => {
    const created = await call(h, "POST", "/requests", { body: REQUEST });
    const id = created.json.requestId;
    const approved = await call(h, "POST", `/requests/${id}/approve`, { paid: true });
    const token = approved.json.payload.grantToken;
    assert.match(token, /^grt_/);
    const list = await call(h, "GET", "/requests?limit=50");
    const row = list.json.requests.find((r: any) => r.requestId === id);
    assert.ok(row, "the approved request is listed");
    assert.equal(row.decision, "approved");
    assert.ok(!JSON.stringify(list.json).includes(token), "the grant token must not appear in the free listing");
  });
});
