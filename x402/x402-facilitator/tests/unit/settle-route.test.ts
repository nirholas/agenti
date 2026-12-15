import { describe, it, expect, vi } from 'vitest';

import { createSettleRoute } from '../../src/routes/settle.js';

const FROM = '0x1234567890abcdef1234567890abcdef12345678';
const PAY_TO = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const NONCE = '0x0000000000000000000000000000000000000000000000000000000000000001';
const SIGNATURE = '0x' + '11'.repeat(65);

const requirements = {
  payTo: PAY_TO,
  maxAmountRequired: '1000',
  asset: BASE_USDC,
  chainId: 8453,
};

function fakeFacilitator() {
  const settle = vi.fn(async () => ({
    success: true as const,
    transaction: '0xabc' as `0x${string}`,
    network: 'base',
    payer: FROM as `0x${string}`,
  }));
  return { settle };
}

async function post(route: ReturnType<typeof createSettleRoute>, body: unknown) {
  return route.request('/', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /settle', () => {
  it('settles the x402 v2 payload documented in the README', async () => {
    const facilitator = fakeFacilitator();
    const route = createSettleRoute(facilitator as never);

    const res = await post(route, {
      paymentPayload: {
        x402Version: 2,
        scheme: 'exact',
        network: 'eip155:8453',
        payload: {
          signature: SIGNATURE,
          authorization: {
            from: FROM,
            to: PAY_TO,
            value: '1000',
            validAfter: '0',
            validBefore: '4102444800',
            nonce: NONCE,
          },
        },
      },
      paymentRequirements: requirements,
    });

    expect(res.status).toBe(200);
    expect(facilitator.settle).toHaveBeenCalledTimes(1);
    const [payment] = facilitator.settle.mock.calls[0] as unknown as [Record<string, any>];
    expect(payment.chainId).toBe(8453);
    expect(payment.token).toBe(BASE_USDC);
    expect(payment.authorization.value).toBe(1000n);
    expect(payment.authorization.from).toBe(FROM);
    expect(payment.signature).toBe(SIGNATURE);
  });

  it('settles a v1 payload', async () => {
    const facilitator = fakeFacilitator();
    const route = createSettleRoute(facilitator as never);

    const res = await post(route, {
      paymentPayload: {
        x402Version: 1,
        chainId: 8453,
        asset: BASE_USDC,
        signature: SIGNATURE,
        authorization: {
          from: FROM,
          to: PAY_TO,
          value: '1000',
          validAfter: '0',
          validBefore: '4102444800',
          nonce: NONCE,
        },
      },
      paymentRequirements: requirements,
    });

    expect(res.status).toBe(200);
    const [payment] = facilitator.settle.mock.calls[0] as unknown as [Record<string, any>];
    expect(payment.chainId).toBe(8453);
    expect(payment.token).toBe(BASE_USDC);
  });
});
