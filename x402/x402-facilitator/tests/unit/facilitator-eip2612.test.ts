import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Address, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import type { PaymentRequirements, X402PaymentV1 } from '../../src/types/index.js';

// ---------------------------------------------------------------------------
// Mocks: declared before the module under test is imported
// ---------------------------------------------------------------------------

const FACILITATOR_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80' as const;
const FACILITATOR = privateKeyToAccount(FACILITATOR_KEY).address;

const PERMIT_HASH = ('0x' + '01'.repeat(32)) as Hex;
const TRANSFER_HASH = ('0x' + '02'.repeat(32)) as Hex;

// Chain state the tests control.
const chain = {
  onChainNonce: 0n,
  receipts: {} as Record<string, 'success' | 'reverted'>,
  // What the permit does to the owner's nonce when it is mined.
  permitBumpsNonce: true,
};

const mockVerifyTypedData = vi.fn<(...args: unknown[]) => Promise<boolean>>();
const mockWriteContract = vi.fn(async ({ functionName }: { functionName: string }) => {
  if (functionName === 'permit') return PERMIT_HASH;
  if (functionName === 'transferFrom') return TRANSFER_HASH;
  throw new Error(`unexpected write: ${functionName}`);
});
const mockReadContract = vi.fn(async ({ functionName }: { functionName: string }) => {
  if (functionName === 'balanceOf') return 10n ** 24n;
  if (functionName === 'nonces') return chain.onChainNonce;
  throw new Error(`unexpected read: ${functionName}`);
});
const mockWaitForReceipt = vi.fn(async ({ hash }: { hash: Hex }) => {
  const status = chain.receipts[hash] ?? 'success';
  if (hash === PERMIT_HASH && status === 'success' && chain.permitBumpsNonce) chain.onChainNonce += 1n;
  return { status };
});

vi.mock('viem', async () => {
  const actual = await vi.importActual<typeof import('viem')>('viem');
  return {
    ...actual,
    verifyTypedData: (...args: unknown[]) => mockVerifyTypedData(...args),
    createPublicClient: () => ({ readContract: mockReadContract, waitForTransactionReceipt: mockWaitForReceipt }),
    createWalletClient: () => ({ writeContract: mockWriteContract }),
  };
});

vi.mock('../../src/utils/metrics.js', () => ({
  metrics: {
    verifyRequests: { inc: vi.fn() },
    verifyLatency: { observe: vi.fn() },
    verifyErrors: { inc: vi.fn() },
    settleRejected: { inc: vi.fn() },
    settleSuccess: { inc: vi.fn() },
    settleFailed: { inc: vi.fn() },
    settleLatency: { observe: vi.fn() },
  },
}));

vi.mock('../../src/utils/logger.js', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../../src/config/env.js', () => ({
  env: {
    FACILITATOR_PRIVATE_KEY: '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
    BASE_RPC_URL: 'https://base.example.com',
    BASE_SEPOLIA_RPC_URL: 'https://base-sepolia.example.com',
    ARBITRUM_RPC_URL: 'https://arb.example.com',
    ARBITRUM_SEPOLIA_RPC_URL: 'https://arb-sepolia.example.com',
    ETHEREUM_RPC_URL: 'https://eth.example.com',
    PORT: 3402,
    HOST: '0.0.0.0',
    RATE_LIMIT_MAX: 100,
    RATE_LIMIT_WINDOW_MS: 60_000,
    CORS_ORIGINS: '*',
    LOG_LEVEL: 'error',
  },
}));

vi.mock('../../src/config/chains.js', () => ({
  getChainConfig: (chainId: number) =>
    chainId === 42161
      ? { chainId: 42161, name: 'Arbitrum One', rpcUrl: 'https://arb1.arbitrum.io/rpc', blockExplorerUrl: 'https://arbiscan.io' }
      : undefined,
}));

import { Facilitator } from '../../src/core/facilitator.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// The EIP-2612 settlement token in src/config/tokens.ts (Arbitrum One).
const PERMIT_TOKEN: Address = '0xD74f5255D557944cf7Dd0E45FF521520002D5748';
const OWNER: Address = '0x1111111111111111111111111111111111111111';
const PAYEE: Address = '0x2222222222222222222222222222222222222222';
const SIGNATURE = ('0x' + 'ab'.repeat(64) + '1c') as Hex;
const VALUE = 10n ** 18n;
const now = BigInt(Math.floor(Date.now() / 1000));

function makePermitPayment(overrides?: { spender?: Address; nonce?: bigint }): X402PaymentV1 {
  return {
    x402Version: 1,
    chainId: 42161,
    token: PERMIT_TOKEN,
    scheme: 'eip2612',
    authorization: {
      from: OWNER,
      to: PAYEE,
      value: VALUE,
      validAfter: 0n,
      validBefore: now + 3600n,
      nonce: ('0x' + '00'.repeat(32)) as Hex,
    },
    permit: {
      owner: OWNER,
      spender: overrides?.spender ?? FACILITATOR,
      to: PAYEE,
      value: VALUE,
      nonce: overrides?.nonce ?? 0n,
      deadline: now + 3600n,
    },
    signature: SIGNATURE,
  };
}

const requirements: PaymentRequirements = {
  chainId: 42161,
  asset: PERMIT_TOKEN,
  payTo: PAYEE,
  maxAmountRequired: VALUE,
};

function writtenFunctions(): string[] {
  return mockWriteContract.mock.calls.map(([args]) => (args as { functionName: string }).functionName);
}

// Regression for #21: an EIP-2612 settlement is two transactions, but a failure
// came back as one "Transaction reverted on-chain" with no permit hash, so a
// caller could not tell whether the permit nonce was spent. A reverted permit
// was also not noticed: transferFrom was sent anyway.
describe('Facilitator EIP-2612 settlement reporting', () => {
  let facilitator: Facilitator;

  beforeEach(() => {
    mockVerifyTypedData.mockReset();
    mockVerifyTypedData.mockResolvedValue(true);
    mockWriteContract.mockClear();
    chain.onChainNonce = 0n;
    chain.receipts = {};
    chain.permitBumpsNonce = true;
    facilitator = new Facilitator({
      privateKey: FACILITATOR_KEY,
      chains: [{ chainId: 42161, rpcUrl: 'https://arb.example.com' }],
    } as unknown as ConstructorParameters<typeof Facilitator>[0]);
  });

  it('returns both transaction hashes on success', async () => {
    const res = await facilitator.settle(makePermitPayment(), requirements);
    expect(res).toMatchObject({ success: true, transaction: TRANSFER_HASH, permitTransaction: PERMIT_HASH });
    expect(writtenFunctions()).toEqual(['permit', 'transferFrom']);
  });

  it('stops after a reverted permit and reports that the nonce is unspent', async () => {
    chain.receipts[PERMIT_HASH] = 'reverted';
    const res = await facilitator.settle(makePermitPayment(), requirements);
    expect(writtenFunctions()).toEqual(['permit']);
    expect(res).toMatchObject({
      success: false,
      failedStep: 'permit',
      permitTransaction: PERMIT_HASH,
      nonceConsumed: false,
    });
  });

  it('reports a spent nonce when the permit was already used by someone else', async () => {
    chain.receipts[PERMIT_HASH] = 'reverted';
    // Another sender submitted the same permit first: our copy reverts, but the
    // owner's nonce has moved past the signed one.
    mockWaitForReceipt.mockImplementationOnce(async ({ hash }: { hash: Hex }) => {
      chain.onChainNonce = 1n;
      return { status: chain.receipts[hash] ?? 'success' };
    });
    const res = await facilitator.settle(makePermitPayment(), requirements);
    expect(res).toMatchObject({ success: false, failedStep: 'permit', nonceConsumed: true });
  });

  it('reports which leg failed and that the nonce is spent when transferFrom reverts', async () => {
    chain.receipts[TRANSFER_HASH] = 'reverted';
    const res = await facilitator.settle(makePermitPayment(), requirements);
    expect(writtenFunctions()).toEqual(['permit', 'transferFrom']);
    expect(res).toMatchObject({
      success: false,
      failedStep: 'transfer',
      permitTransaction: PERMIT_HASH,
      transaction: TRANSFER_HASH,
      nonceConsumed: true,
    });
  });

  it('reports a spent nonce when transferFrom cannot be sent after a mined permit', async () => {
    mockWriteContract.mockImplementationOnce(async () => PERMIT_HASH);
    mockWriteContract.mockImplementationOnce(async () => {
      throw new Error('execution reverted: ERC20: insufficient allowance');
    });
    const res = await facilitator.settle(makePermitPayment(), requirements);
    expect(res).toMatchObject({
      success: false,
      failedStep: 'transfer',
      permitTransaction: PERMIT_HASH,
      nonceConsumed: true,
    });
  });

  it('rejects a permit whose spender is not this facilitator before sending anything', async () => {
    const other: Address = '0x3333333333333333333333333333333333333333';
    const res = await facilitator.settle(makePermitPayment({ spender: other }), requirements);
    expect(res).toMatchObject({ success: false, failedStep: 'verify' });
    expect(writtenFunctions()).toEqual([]);
  });

  it('rejects a permit whose nonce is already spent on-chain', async () => {
    chain.onChainNonce = 1n;
    const res = await facilitator.verify(makePermitPayment({ nonce: 0n }), requirements);
    expect(res).toMatchObject({ isValid: false, invalidReason: 'Permit nonce already used' });
  });
});
