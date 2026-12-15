import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getNonceStore, initNonceStore, redactRedisUrl, resetNonceStore } from '../../src/core/nonce-store.js';
import { logger } from '../../src/utils/logger.js';

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf-8')) as {
  dependencies?: Record<string, string>;
};

afterEach(() => {
  resetNonceStore();
  vi.restoreAllMocks();
});

describe('nonce store Redis backend', () => {
  it('declares ioredis as a runtime dependency, so REDIS_URL can actually load it', async () => {
    expect(pkg.dependencies?.ioredis).toBeTruthy();
    const mod = await import('ioredis');
    expect(typeof mod.default).toBe('function');
  });

  it('falls back to a working in-memory store when the configured Redis is unreachable', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = await getNonceStore('redis://127.0.0.1:1');
    const expiresAt = Math.floor(Date.now() / 1000) + 60;

    await store.set('eip155:8453', '0xAbC0000000000000000000000000000000000001', '0x01', expiresAt);

    expect(await store.has('eip155:8453', '0xabc0000000000000000000000000000000000001', '0x01')).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('falling back to in-memory store'));
  });

  it('closes the failed Redis client instead of leaving it reconnecting in the background', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

    await getNonceStore('redis://127.0.0.1:1');
    // The client's retry strategy would reconnect after 100ms, 200ms, ...
    await new Promise((resolve) => setTimeout(resolve, 500));

    const reconnectNoise = errors.mock.calls.filter((call) =>
      String(call[0]).includes('[ioredis] Unhandled error event')
    );
    expect(reconnectNoise).toEqual([]);
  });

  it.skipIf(!process.env.TEST_REDIS_URL)(
    'shares recorded nonces between store instances through a real Redis',
    async () => {
      const url = process.env.TEST_REDIS_URL as string;
      const nonce = `0x${Date.now().toString(16)}`;
      const expiresAt = Math.floor(Date.now() / 1000) + 60;

      const first = await getNonceStore(url);
      await first.set('eip155:8453', '0x00000000000000000000000000000000000000aa', nonce, expiresAt);

      resetNonceStore();
      const second = await getNonceStore(url);

      expect(second).not.toBe(first);
      expect(await second.has('eip155:8453', '0x00000000000000000000000000000000000000aa', nonce)).toBe(true);
    }
  );
});

describe('initNonceStore (what src/index.ts calls with REDIS_URL)', () => {
  it('uses the in-memory store when REDIS_URL is unset, and says so', async () => {
    const info = vi.spyOn(logger, 'info').mockImplementation(() => {});

    const store = await initNonceStore(undefined);

    expect(store.backend).toBe('memory');
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ nonceStore: 'memory' }),
      expect.stringContaining('in-memory'),
    );
  });

  it('warns that replay protection is process-local when REDIS_URL is set but unreachable', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});

    const store = await initNonceStore('redis://user:secret@127.0.0.1:1/0');

    expect(store.backend).toBe('memory');
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ nonceStore: 'memory', redis: 'redis://127.0.0.1:1/0' }),
      expect.stringContaining('REDIS_URL is set but Redis is unreachable'),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret');
  });

  it('never logs Redis credentials', () => {
    expect(redactRedisUrl('rediss://default:p4ss@cache.example.com:6380/2')).toBe('rediss://cache.example.com:6380/2');
    expect(redactRedisUrl('redis://localhost:6379')).toBe('redis://localhost:6379');
    expect(redactRedisUrl('not a url')).toBe('(unparseable REDIS_URL)');
  });

  it.skipIf(!process.env.TEST_REDIS_URL)('uses Redis when REDIS_URL points at a live server, and says so', async () => {
    const info = vi.spyOn(logger, 'info').mockImplementation(() => {});
    const url = process.env.TEST_REDIS_URL as string;

    const store = await initNonceStore(url);

    expect(store.backend).toBe('redis');
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ nonceStore: 'redis', redis: redactRedisUrl(url) }),
      expect.stringContaining('Redis'),
    );
  });
});
