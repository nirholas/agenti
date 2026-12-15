import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Address, Hex } from 'viem';

import type { NonceStore } from '../../src/core/nonce-store.js';
import type { PaymentRequirements, X402Payment } from '../../src/types/index.js';

// Settled-nonce replay protection: the facilitator records every authorization
// it settles in its nonce store (Redis when REDIS_URL is set, in-memory
// otherwise) and /verify refuses an authorization already recorded there, so a
// verify-only resource server cannot release twice for one payment, even when
// the second request reaches a different facilitator instance.

const mockVerifyTypedData = vi.fn<(...args: unknown[]) => Promise<boolean>>();
const mockWriteContract = vi.fn<(...args: unknown[]) => Promise<Hex>>();
const mockWaitForReceipt = vi.fn<(...args: unknown[]) => Promise<{ status: string }>>();

vi.mock('viem', async () => {
  const actual = await vi.importActual<typeof import('viem')>('viem');
  return {
    ...actual,
    verifyTypedData: (...args: unknown[]) => mockVerifyTypedData(...args),
    createPublicClient: () => ({
      readContract: async () => 10_000_000n,
      waitForTransactionReceipt: (...args: unknown[]) => mockWaitForReceipt(...args),
    }),
    createWalletClient: () => ({
      writeContract: (...args: unknown[]) => mockWriteContract(...args),
    }),
  };
});

vi.mock('../../src/utils/metrics.js', () => {
  const counter = () => ({ inc: vi.fn(), observe: vi.fn() });
  return {
    metrics: {
      verifyRequests: counter(),
      verifyLatency: counter(),
      verifyErrors: counter(),
      settleRejected: counter(),
      settleSuccess: counter(),
      settleFailed: counter(),
      settleLatency: counter(),
    },
  };
});

vi.mock('../../src/utils/logger.js', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../../src/config/env.js', () => ({
  env: {
    FACILITATOR_PRIVATE_KEY: '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
    BASE_RPC_URL: 'https://base.example.com',
    LOG_LEVEL: 'error',
  },
}));

vi.mock('../../src/config/chains.js', () => ({
  getChainConfig: (chainId: number) =>
    chainId === 8453
      ? { chainId: 8453, name: 'Base', rpcUrl: 'https://mainnet.base.org', blockExplorerUrl: 'https://basescan.org' }
      : undefined,
}));

import { Facilitator } from '../../src/core/facilitator.js';
import { createMemoryNonceStore, initNonceStore, resetNonceStore } from '../../src/core/nonce-store.js';
import { logger } from '../../src/utils/logger.js';

const PRIVATE_KEY: Hex = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const USDC_BASE: Address = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const PAYER: Address = '0x1111111111111111111111111111111111111111';
const PAYEE: Address = '0x2222222222222222222222222222222222222222';
const SIGNATURE: Hex = ('0x' + 'ab'.repeat(64) + '1c') as Hex;

function uniqueNonce(): Hex {
  return `0x${crypto.randomUUID().replace(/-/g, '').padStart(64, '0')}` as Hex;
}

function makePayment(nonce: Hex): X402Payment {
  const now = Math.floor(Date.now() / 1000);
  return {
    chainId: 8453,
    token: USDC_BASE,
    authorization: {
      from: PAYER,
      to: PAYEE,
      value: 1_000_000n,
      validAfter: BigInt(now - 3600),
      validBefore: BigInt(now + 3600),
      nonce,
    },
    signature: SIGNATURE,
  };
}

const requirements: PaymentRequirements = {
  chainId: 8453,
  asset: USDC_BASE,
  payTo: PAYEE,
  maxAmountRequired: 1_000_000n,
};

function facilitatorWith(nonceStore?: NonceStore): Facilitator {
  return new Facilitator({
    privateKey: PRIVATE_KEY,
    chains: [{ chainId: 8453, rpcUrl: 'https://base.example.com' }],
    nonceStore,
  } as ConstructorParameters<typeof Facilitator>[0]);
}

beforeEach(() => {
  mockVerifyTypedData.mockReset().mockResolvedValue(true);
  mockWriteContract.mockReset().mockResolvedValue(('0x' + 'cd'.repeat(32)) as Hex);
  mockWaitForReceipt.mockReset().mockResolvedValue({ status: 'success' });
});

afterEach(() => {
  resetNonceStore();
  vi.mocked(logger.info).mockClear();
  vi.mocked(logger.warn).mockClear();
  vi.mocked(logger.error).mockClear();
});

describe('settled-nonce replay protection', () => {
  it('rejects verify for an authorization whose nonce the configured store already holds', async () => {
    const nonce = uniqueNonce();
    const nonceStore = createMemoryNonceStore();
    await nonceStore.set('8453', PAYER, nonce, Math.floor(Date.now() / 1000) + 3600);

    const res = await facilitatorWith(nonceStore).verify(makePayment(nonce), requirements);

    expect(res).toMatchObject({ isValid: false, invalidReason: 'Authorization already settled' });
  });

  it('records a settled authorization so another instance sharing the store refuses to verify it again', async () => {
    const nonce = uniqueNonce();
    const shared = createMemoryNonceStore();

    const settled = await facilitatorWith(shared).settle(makePayment(nonce), requirements);
    expect(settled.success).toBe(true);

    expect(await shared.has('8453', PAYER, nonce)).toBe(true);
    const again = await facilitatorWith(shared).verify(makePayment(nonce), requirements);
    expect(again).toMatchObject({ isValid: false, invalidReason: 'Authorization already settled' });
    expect(mockWriteContract).toHaveBeenCalledTimes(1);
  });

  it('does not record an authorization whose transfer reverted', async () => {
    const nonce = uniqueNonce();
    const store = createMemoryNonceStore();
    mockWaitForReceipt.mockResolvedValue({ status: 'reverted' });

    const res = await facilitatorWith(store).settle(makePayment(nonce), requirements);

    expect(res.success).toBe(false);
    expect(await store.has('8453', PAYER, nonce)).toBe(false);
  });

  it('still reports a confirmed transfer as settled when the store cannot record it', async () => {
    const nonce = uniqueNonce();
    const failingStore: NonceStore = {
      backend: 'redis',
      has: async () => false,
      set: async () => {
        throw new Error('Connection is closed.');
      },
    };

    const res = await facilitatorWith(failingStore).settle(makePayment(nonce), requirements);

    expect(res.success).toBe(true);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ error: 'Connection is closed.' }),
      expect.stringContaining('could not record'),
    );
  });

  it('keeps an in-memory store when no store is configured (REDIS_URL unset)', async () => {
    const nonce = uniqueNonce();
    const facilitator = facilitatorWith();

    expect((await facilitator.settle(makePayment(nonce), requirements)).success).toBe(true);
    expect(await facilitator.verify(makePayment(nonce), requirements)).toMatchObject({
      isValid: false,
      invalidReason: 'Authorization already settled',
    });
  });

  it.skipIf(!process.env.TEST_REDIS_URL)(
    'shares settled nonces between two facilitator instances through a real Redis (REDIS_URL)',
    async () => {
      const url = process.env.TEST_REDIS_URL as string;
      const nonce = uniqueNonce();

      const first = await initNonceStore(url);
      expect(first.backend).toBe('redis');
      const instanceA = facilitatorWith(first);

      resetNonceStore();
      const second = await initNonceStore(url);
      expect(second).not.toBe(first);
      const instanceB = facilitatorWith(second);

      expect((await instanceB.verify(makePayment(nonce), requirements)).isValid).toBe(true);
      expect((await instanceA.settle(makePayment(nonce), requirements)).success).toBe(true);
      expect(await instanceB.verify(makePayment(nonce), requirements)).toMatchObject({
        isValid: false,
        invalidReason: 'Authorization already settled',
      });
    },
  );
});
