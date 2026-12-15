import { describe, it, expect, vi } from 'vitest';
import { Hono } from 'hono';

vi.mock('../../src/utils/logger.js', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { x402PaymentRequired } from '../../src/middleware/x402-resource-server.js';
import { paymentRequiredSchema } from '../../src/middleware/validate.js';

const requirements = {
  chainId: 8453 as const,
  asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as const,
  payTo: '0x2222222222222222222222222222222222222222' as const,
  maxAmountRequired: 1000n,
};

const paymentHeader = JSON.stringify({ x402Version: 1, chainId: 8453 });

function appWith(fetchFn: typeof fetch) {
  const handler = vi.fn((c) => c.json({ secret: 'paid content' }));
  const app = new Hono();
  app.get('/paid', x402PaymentRequired({ facilitatorUrl: 'https://facilitator.test', paymentRequirements: requirements, fetchFn }), handler);
  return { app, handler };
}

describe('x402PaymentRequired middleware', () => {
  it('sends the facilitator a body its /verify and /settle routes accept', async () => {
    const bodies: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      bodies.push({ url, body: JSON.parse(String(init.body)) });
      const isSettle = url.endsWith('/settle');
      return new Response(JSON.stringify(isSettle ? { success: true, txHash: '0xabc' } : { isValid: true }));
    }) as unknown as typeof fetch;
    const { app, handler } = appWith(fetchFn);

    const res = await app.request('/paid', { headers: { 'x-402-payment': paymentHeader } });

    expect(res.status).toBe(200);
    expect(handler).toHaveBeenCalledOnce();
    expect(bodies.map((b) => b.url)).toEqual(['https://facilitator.test/verify', 'https://facilitator.test/settle']);
    for (const { body } of bodies) {
      expect(body.paymentPayload).toEqual(JSON.parse(paymentHeader));
      expect(paymentRequiredSchema.safeParse(body.paymentRequirements).success).toBe(true);
    }
  });

  it('does not release the resource when settlement fails', async () => {
    const fetchFn = vi.fn(async (url: string) => new Response(JSON.stringify(
      url.endsWith('/settle') ? { success: false, errorReason: 'Transaction reverted on-chain' } : { isValid: true },
    ))) as unknown as typeof fetch;
    const { app, handler } = appWith(fetchFn);

    const res = await app.request('/paid', { headers: { 'x-402-payment': paymentHeader } });

    expect(res.status).toBe(402);
    expect(handler).not.toHaveBeenCalled();
  });

  it('returns 402 with serializable requirements when no payment is attached', async () => {
    const { app, handler } = appWith(vi.fn() as unknown as typeof fetch);
    const res = await app.request('/paid');
    expect(res.status).toBe(402);
    const body = (await res.json()) as { paymentRequirements: unknown };
    expect(paymentRequiredSchema.safeParse(body.paymentRequirements).success).toBe(true);
    expect(handler).not.toHaveBeenCalled();
  });
});
