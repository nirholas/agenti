// A run whose navigation is certain to be refused must be rejected before the
// payment settles. The runner aborts any `goto` whose host is outside the flow's
// allowlist, so blockedGoto() has to find the same step ahead of time.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blockedGoto, loadFlows, parseFlow } from "../src/flow.js";

const { flows } = loadFlows("flows");
const booking = flows.get("demo-booking");
assert.ok(booking, "the bundled demo-booking flow loads");

describe("blockedGoto", () => {
  it("lets a bundled flow run against localhost, its own allowlist", () => {
    assert.equal(blockedGoto(booking, {}, "http://localhost:4034"), null);
  });

  it("flags a bundled flow when PUBLIC_BASE_URL points at a public host", () => {
    const blocked = blockedGoto(booking, {}, "https://bridge.example.com");
    assert.ok(blocked, "the first goto resolves to bridge.example.com, which the flow does not allow");
    assert.equal(blocked.step, 1);
    assert.equal(blocked.host, "bridge.example.com");
  });

  it("accepts that host once the operator adds it to EXTRA_ALLOW_HOSTS", () => {
    assert.equal(blockedGoto(booking, {}, "https://bridge.example.com", ["bridge.example.com"]), null);
  });

  it("checks gotos whose URL comes from a caller input", () => {
    const flow = parseFlow(
      [
        "name: open-page",
        "allowHosts: [example.com]",
        "inputs:",
        "  url: { type: string, required: true }",
        "steps:",
        '  - goto: "{{inputs.url}}"',
      ].join("\n"),
      "open-page.yaml",
    );
    assert.equal(blockedGoto(flow, { url: "https://www.example.com/a" }, "http://localhost:4034"), null);
    const blocked = blockedGoto(flow, { url: "https://evil.test/a" }, "http://localhost:4034");
    assert.equal(blocked?.host, "evil.test");
    assert.ok(blockedGoto(flow, { url: "not a url" }, "http://localhost:4034"), "an unparseable URL cannot be visited either");
  });

  it("ignores an optional goto, because the runner logs its failure and carries on", () => {
    const flow = parseFlow(
      [
        "name: optional-goto",
        "allowHosts: [example.com]",
        "steps:",
        '  - goto: "https://example.com/"',
        '  - goto: "https://elsewhere.test/"',
        "    optional: true",
      ].join("\n"),
      "optional-goto.yaml",
    );
    assert.equal(blockedGoto(flow, {}, "http://localhost:4034"), null);
  });
});
