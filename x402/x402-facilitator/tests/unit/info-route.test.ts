import { describe, it, expect } from 'vitest';

import { createInfoRoute } from '../../src/routes/info.js';
import { CHAIN_CONFIGS } from '../../src/config/chains.js';
import { FACILITATOR_VERSION } from '../../src/constants.js';

describe('GET /info', () => {
  it('returns the facilitator metadata with its version and supported tokens', async () => {
    const facilitator = { getAddress: () => '0x1111111111111111111111111111111111111111' };
    const config = {
      chains: [{ ...CHAIN_CONFIGS.base, rpcUrl: 'https://base.example.com' }],
    };
    const route = createInfoRoute(facilitator as never, config as never);

    const res = await route.request('/');

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.version).toBe(FACILITATOR_VERSION);
    expect(body.x402Version).toBe(2);
    expect(body.facilitatorAddress).toBe('0x1111111111111111111111111111111111111111');
    expect(body.supportedChains[0].network).toBe('base');
    expect(body.supportedChains[0].tokens[0].symbol).toBe('USDC');
  });
});
