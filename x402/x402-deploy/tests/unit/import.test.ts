/**
 * Import command: importing from environment variables must produce a
 * config the real schema accepts, and reject values it cannot represent.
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
    warn: vi.fn().mockReturnThis(),
    text: "",
  })),
}));

vi.mock("../../src/cli/prompt.js", () => ({
  prompt: vi.fn(async () => ({ sourceType: "env" })),
}));

import { importCommand } from "../../src/cli/commands/import.js";
import { X402ConfigSchema } from "../../src/types/config.js";

const ENV_KEYS = [
  "X402_PROJECT_NAME",
  "X402_PROJECT_TYPE",
  "X402_WALLET",
  "X402_NETWORK",
  "X402_TOKEN",
  "X402_FACILITATOR",
  "X402_DEFAULT_PRICE",
  "X402_ROUTE_0_PATTERN",
  "X402_ROUTE_0_PRICE",
  "X402_DISCOVERY_ENABLED",
  "X402_DISCOVERY_INSTRUCTIONS",
];

describe("importCommand from environment", () => {
  let testDir: string;
  let originalCwd: string;

  beforeEach(async () => {
    originalCwd = process.cwd();
    testDir = await fs.mkdtemp(path.join(os.tmpdir(), "x402-import-"));
    process.chdir(testDir);
    for (const key of ENV_KEYS) delete process.env[key];
    process.env.X402_WALLET = "0x1234567890abcdef1234567890abcdef12345678";
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    for (const key of ENV_KEYS) delete process.env[key];
    vi.restoreAllMocks();
    await fs.remove(testDir);
  });

  it("writes a schema-valid config from defaults, routes and discovery", async () => {
    process.env.X402_ROUTE_0_PATTERN = "GET /api/data";
    process.env.X402_ROUTE_0_PRICE = "$0.01";
    process.env.X402_DISCOVERY_ENABLED = "true";
    process.env.X402_DISCOVERY_INSTRUCTIONS = "Query the data API";

    await importCommand({});

    const written = await fs.readJSON(path.join(testDir, "x402.config.json"));
    const parsed = X402ConfigSchema.safeParse(written);
    expect(parsed.success, parsed.success ? "" : JSON.stringify(parsed.error.issues)).toBe(true);
    expect(written.pricing.routes["GET /api/data"]).toBe("$0.01");
    expect(written.discovery.autoRegister).toBe(true);
  });

  it("exits with an error for an unsupported project type instead of writing a bad config", async () => {
    process.env.X402_PROJECT_TYPE = "express";
    const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new Error(`exit:${code}`);
    }) as never);

    await expect(importCommand({})).rejects.toThrow("exit:1");

    expect(exit).toHaveBeenCalledWith(1);
    expect(await fs.pathExists(path.join(testDir, "x402.config.json"))).toBe(false);
  });
});
