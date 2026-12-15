// The instruments are signed statements of a price, so their arithmetic has to
// hold: quantity x unitPriceUsd must equal priceUsd, and a sub-cent price must not
// be rounded into $0.00 or into "the positions have met".

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { before, describe, it } from "node:test";

type Service = typeof import("../src/service.js");
let svc: Service;

before(async () => {
  process.env.SIGNING_SECRET = "test-secret";
  process.chdir(mkdtempSync(path.join(tmpdir(), "negotiator-pricing-")));
  svc = await import("../src/service.js");
});

function open(unitPriceUsd: number, quantity: number) {
  const store = new svc.ThreadStore();
  const checked = svc.validateOffer({
    from: "agent:buyer",
    fromSide: "buyer",
    to: "agent:seller",
    item: "widgets",
    quantity,
    unitPriceUsd,
  });
  assert.ok(checked.input, checked.error);
  return { store, ...svc.openOffer(store, checked.input) };
}

describe("instrument arithmetic", () => {
  it("quantity x unitPriceUsd equals priceUsd for a unit price with a fraction of a cent", () => {
    const { instrument } = open(1.855, 200);
    const p = instrument.payload;
    assert.ok(Math.abs(p.quantity * p.unitPriceUsd - p.priceUsd) < 1e-6, `${p.quantity} x ${p.unitPriceUsd} != ${p.priceUsd}`);
  });

  it("a sub-cent unit price is kept, not rounded to $0.00", () => {
    const { instrument } = open(0.004, 1);
    assert.equal(instrument.payload.unitPriceUsd, 0.004);
    assert.equal(instrument.payload.priceUsd, 0.004);
  });

  it("a gap smaller than a cent is reported as a gap, not as the positions having met", () => {
    const { store, instrument } = open(0.004, 1);
    const counter = svc.counterOffer(store, instrument.payload.instrumentId, { from: "agent:seller", unitPriceUsd: 0.005 });
    assert.ok(counter.ok);
    const c = counter.instrument.payload.concession!;
    assert.equal(c.gapUsd, 0.001);
    assert.notEqual(c.note, "Positions have met. Accept to close.");
  });

  it("a unit price that rounds to nothing is refused by validation", () => {
    const r = svc.validateOffer({ from: "a", fromSide: "buyer", to: "b", item: "x", unitPriceUsd: 0.0000001 });
    assert.ok(r.error);
  });

  it("two-decimal prices come out exactly as before", () => {
    const { instrument } = open(1.85, 200);
    assert.equal(instrument.payload.unitPriceUsd, 1.85);
    assert.equal(instrument.payload.priceUsd, 370);
  });
});
