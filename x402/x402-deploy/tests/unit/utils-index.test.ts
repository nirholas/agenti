import { describe, it, expect } from "vitest";
import * as utils from "../../src/utils/index.js";

describe("utils index", () => {
  it("exports one working implementation of each name several modules define", () => {
    expect(utils.isValidChainId("eip155:8453")).toBe(true);
    expect(utils.isValidChainId("base")).toBe(false);
    expect(utils.isValidPrice("$0.01")).toBe(true);
    expect(utils.isValidPrice("free")).toBe(false);
    expect(utils.isValidUrl("https://example.com")).toBe(true);
    expect(utils.isValidUrl("not a url")).toBe(false);
    expect(utils.truncate("abcdefghij", 5)).toHaveLength(5);
  });
});
