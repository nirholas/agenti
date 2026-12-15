import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = '0x' + '11'.repeat(32);
const saved = { ...process.env };

async function freshConfig(env: Record<string, string>) {
  for (const k of Object.keys(process.env)) if (k.startsWith('ENABLE_') || k.endsWith('_RPC_URL')) delete process.env[k];
  Object.assign(process.env, { FACILITATOR_PRIVATE_KEY: KEY }, env);
  vi.resetModules();
  const mod = await import('../../src/config/env.js');
  return mod.loadConfig();
}

describe('ENABLE_* chain flags', () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => {
    process.env = { ...saved };
  });

  it('turns a chain off when its flag is the string "false"', async () => {
    const cfg = await freshConfig({
      ENABLE_BASE: 'false',
      ENABLE_BASE_SEPOLIA: 'true',
      BASE_SEPOLIA_RPC_URL: 'https://sepolia.base.org',
    });
    expect(cfg.chains.map((c) => c.name)).not.toContain('base');
    expect(cfg.chains).toHaveLength(1);
  });

  it('treats "0", "no" and "off" as off and "1", "yes", "on" as on', async () => {
    for (const off of ['0', 'no', 'off', 'FALSE']) {
      const cfg = await freshConfig({ ENABLE_BASE: off, ENABLE_ARBITRUM: 'on', ARBITRUM_RPC_URL: 'https://arb1.arbitrum.io/rpc' });
      expect(cfg.chains).toHaveLength(1);
    }
    for (const on of ['1', 'yes', 'TRUE']) {
      const cfg = await freshConfig({ ENABLE_BASE: on });
      expect(cfg.chains.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('keeps the defaults when flags are unset', async () => {
    const cfg = await freshConfig({});
    expect(cfg.chains).toHaveLength(1);
  });

  it('rejects a flag value it cannot read instead of guessing', async () => {
    await expect(freshConfig({ ENABLE_BASE: 'maybe' })).rejects.toThrow();
  });
});
