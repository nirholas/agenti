// A paid x402 route settles the payment before its handler runs. Anything the
// service can refuse without the payment must be refused first, or the caller
// pays for an error. These tests count how often the in-test facilitator is
// asked to settle.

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

async function open(): Promise<string> {
  const created = await call(h, "POST", "/requests", { body: REQUEST });
  assert.equal(created.status, 201);
  return created.json.requestId;
}

describe("paid routes refuse what they can before settlement", () => {
  it("an unpaid call for an unknown id still gets the 402 challenge with both rails", async () => {
    const poll = await call(h, "GET", "/requests/apr_nope");
    assert.equal(poll.status, 402);
    assert.equal(poll.json.accepts.length, 2);
    const approve = await call(h, "POST", "/requests/apr_nope/approve");
    assert.equal(approve.status, 402);
    assert.equal(approve.json.accepts.length, 2);
  });

  it("a paid poll of an unknown id is a free 404", async () => {
    const before = h.calls.settle;
    const r = await call(h, "GET", "/requests/apr_nope", { paid: true });
    assert.equal(r.status, 404);
    assert.equal(r.json.error, "NOT_FOUND");
    assert.equal(h.calls.settle, before);
  });

  it("a paid approval of an unknown id is a free 404", async () => {
    const before = h.calls.settle;
    const r = await call(h, "POST", "/requests/apr_nope/approve", { paid: true });
    assert.equal(r.status, 404);
    assert.equal(r.json.error, "NOT_FOUND");
    assert.equal(h.calls.settle, before);
  });

  it("a paid approval of a declined request is a free 409", async () => {
    const id = await open();
    const declined = await call(h, "POST", `/requests/${id}/decline`, { body: { note: "no" } });
    assert.equal(declined.status, 200);
    const before = h.calls.settle;
    const r = await call(h, "POST", `/requests/${id}/approve`, { paid: true });
    assert.equal(r.status, 409);
    assert.equal(r.json.error, "ALREADY_DECIDED");
    assert.equal(h.calls.settle, before);
  });

  it("a paid approval of a pending request settles once and returns the grant", async () => {
    const id = await open();
    const before = h.calls.settle;
    const r = await call(h, "POST", `/requests/${id}/approve`, { paid: true });
    assert.equal(r.status, 200);
    assert.equal(r.json.payload.decision, "approved");
    assert.equal(h.calls.settle, before + 1);
  });

  it("paying an approved request again replays the same grant", async () => {
    const id = await open();
    const first = await call(h, "POST", `/requests/${id}/approve`, { paid: true });
    const second = await call(h, "POST", `/requests/${id}/approve`, { paid: true });
    assert.equal(second.status, 200);
    assert.equal(second.json.payload.grantToken, first.json.payload.grantToken);
  });

  it("a paid poll of a known request settles once", async () => {
    const id = await open();
    const before = h.calls.settle;
    const r = await call(h, "GET", `/requests/${id}`, { paid: true });
    assert.equal(r.status, 200);
    assert.equal(r.json.payload.decision, "pending");
    assert.equal(h.calls.settle, before + 1);
  });
});
