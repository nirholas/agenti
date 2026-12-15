/**
 * Migrate command: every migration path must write an x402.config.json
 * that the real config schema accepts.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs-extra";
import path from "path";
import os from "os";

vi.mock("ora", () => ({
  default: vi.fn(() => ({
    start: vi.fn().mockReturnThis(),
    stop: vi.fn().mockReturnThis(),
    succeed: vi.fn().mockReturnThis(),
    fail: vi.fn().mockReturnThis(),
    text: "",
  })),
}));

const answersByPlatform: Record<string, Record<string, unknown>> = {
  stripe: { hasProducts: true, productCount: "3", avgPrice: "0.01", wallet: "" },
  paypal: { avgTransaction: "5", wallet: "" },
  razorpay: { avgPrice: "0.01", wallet: "" },
  square: { avgPrice: "0.01", wallet: "" },
  custom: { projectName: "my-api", wallet: "", defaultPrice: "$0.001" },
};

let currentPlatform = "stripe";
const wallet = "0x1234567890abcdef1234567890abcdef12345678";

vi.mock("../../src/cli/prompt.js", () => ({
  prompt: vi.fn(async () => ({
    ...answersByPlatform[currentPlatform],
    wallet,
  })),
}));

import { migrateCommand } from "../../src/cli/commands/migrate.js";
import { X402ConfigSchema } from "../../src/types/config.js";

describe("migrateCommand", () => {
  let testDir: string;
  let originalCwd: string;

  beforeEach(async () => {
    originalCwd = process.cwd();
    testDir = await fs.mkdtemp(path.join(os.tmpdir(), "x402-migrate-"));
    process.chdir(testDir);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    vi.restoreAllMocks();
    await fs.remove(testDir);
  });

  for (const platform of ["stripe", "paypal", "razorpay", "square", "custom"] as const) {
    it(`writes a schema-valid config when migrating from ${platform}`, async () => {
      currentPlatform = platform;
      await migrateCommand({ from: platform === "custom" ? undefined : platform });

      const written = await fs.readJSON(path.join(testDir, "x402.config.json"));
      const parsed = X402ConfigSchema.safeParse(written);
      expect(parsed.success, parsed.success ? "" : JSON.stringify(parsed.error.issues)).toBe(true);
      expect(written.payment.wallet).toBe(wallet);
    });
  }
});
