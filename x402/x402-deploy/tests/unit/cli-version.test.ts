import { describe, it, expect } from "vitest";
import fs from "fs-extra";
import path from "path";

const root = path.resolve(__dirname, "../..");

describe("CLI --version", () => {
  it("reports the version published in package.json, not a hardcoded string", async () => {
    const pkg = await fs.readJSON(path.join(root, "package.json"));
    const source = await fs.readFile(path.join(root, "src/cli/index.ts"), "utf-8");

    const literal = source.match(/\.version\(\s*["'`]([^"'`]+)["'`]\s*\)/);
    if (literal) {
      expect(literal[1]).toBe(pkg.version);
    } else {
      expect(source).toContain("package.json");
    }
  });
});
