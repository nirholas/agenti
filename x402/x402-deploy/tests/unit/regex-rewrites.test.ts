import { describe, it, expect } from "vitest";
import { stripAnsi, alignText } from "../../src/utils/format.js";
import { sanitizeString } from "../../src/utils/sanitize.js";
import { builtInChecks } from "../../src/utils/health.js";

describe("control-character handling", () => {
  it("stripAnsi removes colour escape sequences", () => {
    expect(stripAnsi("\u001b[31mred\u001b[0m text")).toBe("red text");
  });

  it("sanitizeString drops angle brackets and control characters", () => {
    expect(sanitizeString("  <b>hi\u0000\u0007\u001f\u007f there</b> ")).toBe("bhi there/b");
  });

  it("sanitizeString keeps printable and non-ASCII text", () => {
    expect(sanitizeString("café ✓ ok")).toBe("café ✓ ok");
  });
});

describe("alignText", () => {
  it("centres text with the extra space on the right", () => {
    expect(alignText("ab", 5, "center")).toBe(" ab  ");
  });
});

describe("cpu health check", () => {
  it("reports measured utilisation and honours the threshold", async () => {
    const healthy = await builtInChecks.cpu(10).check();
    expect(healthy.status).toBe("healthy");
    expect(typeof healthy.metadata?.utilization).toBe("number");

    const degraded = await builtInChecks.cpu(-1).check();
    expect(degraded.status).toBe("degraded");
  });
});
