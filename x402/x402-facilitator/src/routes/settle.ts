import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import type { Hex, Address } from 'viem';

import type { Facilitator, SettlementPayment } from '../core/facilitator.js';
import type { PaymentRequirements, SupportedChainId } from '../types/index.js';
import { paymentPayloadSchema, paymentRequiredSchema, decodePaymentPayload, networkToChainId } from '../middleware/validate.js';

const settleBodySchema = z.object({
  paymentPayload: z.unknown().transform(decodePaymentPayload).pipe(paymentPayloadSchema),
  paymentRequirements: z.unknown().transform(decodePaymentPayload).pipe(paymentRequiredSchema),
});

/**
 * Flatten either payload version into the shape Facilitator.settle reads
 * (chainId, token, bigint authorization). A v2 payload carries its chain as a
 * CAIP-2 network and has no token field, so the token is the asset the
 * resource server required.
 */
function toX402Payment(
  raw: z.infer<typeof paymentPayloadSchema>,
  requirements: z.infer<typeof paymentRequiredSchema>,
): SettlementPayment {
  const v2 = raw.x402Version === 2;
  const authorization = v2 ? raw.payload.authorization : raw.authorization;
  return {
    chainId: (v2 ? networkToChainId(raw.network) : raw.chainId) as SupportedChainId,
    token: (v2 ? requirements.asset : raw.asset) as Address,
    authorization: {
      from: authorization.from as Address,
      to: authorization.to as Address,
      value: BigInt(authorization.value),
      validAfter: BigInt(authorization.validAfter),
      validBefore: BigInt(authorization.validBefore),
      nonce: authorization.nonce as Hex,
    },
    signature: (v2 ? raw.payload.signature : raw.signature) as Hex,
  };
}

function toPaymentRequirements(raw: z.infer<typeof paymentRequiredSchema>): PaymentRequirements {
  return {
    chainId: raw.chainId as SupportedChainId,
    asset: raw.asset as Address,
    payTo: raw.payTo as Address,
    maxAmountRequired: BigInt(raw.maxAmountRequired),
    expiry: raw.expiry,
  };
}

export function createSettleRoute(facilitator: Facilitator): Hono {
  const route = new Hono();

  route.post('/', zValidator('json', settleBodySchema), async (c) => {
    const { paymentPayload: rawPayment, paymentRequirements: rawReqs } = c.req.valid('json');

    const payment = toX402Payment(rawPayment, rawReqs);
    const requirements = toPaymentRequirements(rawReqs);
    const result = await facilitator.settle(payment, requirements);

    return c.json(result, result.success ? 200 : 402);
  });

  return route;
}
