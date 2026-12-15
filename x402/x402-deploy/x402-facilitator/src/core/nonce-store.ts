import { LRUCache } from 'lru-cache';
import type { Redis } from 'ioredis';

import { logger } from '../utils/logger.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface NonceStore {
  /** Where recorded nonces live: shared Redis, or this process's memory. */
  readonly backend: 'redis' | 'memory';

  /**
   * Check if a nonce has been used. Returns true if it was already recorded.
   */
  has(network: string, authorizer: string, nonce: string): Promise<boolean>;

  /**
   * Record a nonce as used. TTL is when the payment authorization expires.
   * @param expiresAt Unix timestamp (seconds) from authorization.validBefore
   */
  set(network: string, authorizer: string, nonce: string, expiresAt: number): Promise<void>;
}

// ─── Composite key helper ─────────────────────────────────────────────────────

function nonceKey(network: string, authorizer: string, nonce: string): string {
  return `x402:nonce:${network}:${authorizer.toLowerCase()}:${nonce.toLowerCase()}`;
}

// ─── In-Memory LRU Store ──────────────────────────────────────────────────────

class MemoryNonceStore implements NonceStore {
  readonly backend = 'memory' as const;

  /**
   * LRU cache: key → expiry timestamp (seconds).
   * Max 100,000 entries — at ~200 bytes each, ~20MB RAM max.
   */
  private readonly cache = new LRUCache<string, number>({
    max: 100_000,
    // Item-level TTL: calculate from the stored expiry
    ttl: 0, // Will set TTL per item
    ttlAutopurge: true,
  });

  async has(network: string, authorizer: string, nonce: string): Promise<boolean> {
    const key = nonceKey(network, authorizer, nonce);
    const entry = this.cache.get(key);
    if (entry === undefined) return false;

    // Double-check expiry (LRU may not have evicted yet)
    if (Date.now() / 1000 > entry) {
      this.cache.delete(key);
      return false;
    }
    return true;
  }

  async set(network: string, authorizer: string, nonce: string, expiresAt: number): Promise<void> {
    const key = nonceKey(network, authorizer, nonce);
    const ttlMs = Math.max(0, (expiresAt - Date.now() / 1000) * 1000);
    this.cache.set(key, expiresAt, { ttl: ttlMs });
  }
}

// ─── Redis Nonce Store ────────────────────────────────────────────────────────

class RedisNonceStore implements NonceStore {
  readonly backend = 'redis' as const;

  constructor(private readonly redis: Redis) {}

  async has(network: string, authorizer: string, nonce: string): Promise<boolean> {
    const key = nonceKey(network, authorizer, nonce);
    const result = await this.redis.exists(key);
    return result === 1;
  }

  async set(network: string, authorizer: string, nonce: string, expiresAt: number): Promise<void> {
    const key = nonceKey(network, authorizer, nonce);
    const ttlSeconds = Math.max(1, Math.ceil(expiresAt - Date.now() / 1000));
    // SET with EX (expire) so it auto-cleans
    await this.redis.set(key, '1', 'EX', ttlSeconds);
  }
}

// ─── Factory ──────────────────────────────────────────────────────────────────

let _store: NonceStore | null = null;

/**
 * Get the singleton nonce store.
 * If REDIS_URL is configured, uses Redis. Otherwise falls back to in-memory LRU.
 */
export async function getNonceStore(redisUrl?: string): Promise<NonceStore> {
  if (_store) return _store;

  if (redisUrl) {
    let redis: Redis | undefined;
    let lastError: Error | undefined;
    let connected = false;
    try {
      const { default: RedisClient } = await import('ioredis');
      redis = new RedisClient(redisUrl, {
        lazyConnect: true,
        retryStrategy: (times) => Math.min(times * 100, 3000),
        maxRetriesPerRequest: 3,
        enableOfflineQueue: false,
      });
      redis.on('error', (error: Error) => {
        lastError = error;
        if (connected) console.warn(`[nonce-store] Redis error: ${error.message}`);
      });
      await redis.connect();
      connected = true;
      _store = new RedisNonceStore(redis);
      return _store;
    } catch (error) {
      // Stop the abandoned client: its retry strategy would otherwise keep
      // reconnecting (and logging) for the life of the process.
      redis?.disconnect();
      const reason = lastError?.message ?? (error instanceof Error ? error.message : String(error));
      console.warn(`[nonce-store] Redis connection failed (${reason}), falling back to in-memory store`);
    }
  }

  _store = new MemoryNonceStore();
  return _store;
}

/**
 * Create a standalone in-memory nonce store (one process, lost on restart).
 */
export function createMemoryNonceStore(): NonceStore {
  return new MemoryNonceStore();
}

/**
 * A Redis URL with its username and password removed, safe to log.
 */
export function redactRedisUrl(redisUrl: string): string {
  try {
    const url = new URL(redisUrl);
    return `${url.protocol}//${url.host}${url.pathname === '/' ? '' : url.pathname}`;
  } catch {
    return '(unparseable REDIS_URL)';
  }
}

/**
 * Open the facilitator's settled-nonce store from REDIS_URL and log which
 * backend replay protection runs on.
 *
 * - REDIS_URL set and reachable: Redis, shared by every facilitator instance.
 * - REDIS_URL set but unreachable: in-memory, with a warning, so the service
 *   still starts (the on-chain nonce check still stops double settlement).
 * - REDIS_URL unset: in-memory, as before Redis support existed.
 */
export async function initNonceStore(redisUrl: string | undefined): Promise<NonceStore> {
  const store = await getNonceStore(redisUrl);
  const redis = redisUrl ? redactRedisUrl(redisUrl) : undefined;

  if (store.backend === 'redis') {
    logger.info(
      { nonceStore: 'redis', redis },
      'Replay protection: settled nonces are recorded in Redis, shared by every facilitator instance',
    );
  } else if (redisUrl) {
    logger.warn(
      { nonceStore: 'memory', redis },
      'REDIS_URL is set but Redis is unreachable: settled nonces are recorded in-memory, in this process only',
    );
  } else {
    logger.info(
      { nonceStore: 'memory' },
      'Replay protection: settled nonces are recorded in-memory, in this process only (set REDIS_URL to share them across instances)',
    );
  }
  return store;
}

/** For testing — reset the singleton */
export function resetNonceStore(): void {
  _store = null;
}
