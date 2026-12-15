import type { Request, Response, NextFunction } from "express";
import { verifyPayment, PaymentVerification } from "./payment-verifier.js";
import { settlePayment, paymentKey, headerDigest, PaymentLedger } from "./settlement.js";
import type { CachedPaidResponse } from "./settlement.js";
import { getPriceForRoute, checkRateLimit, trackRequest } from "./helpers.js";
import type { PricingMatch } from "./helpers.js";
import type { X402Config } from "../types/config.js";

export interface X402MiddlewareOptions {
  config: X402Config;
  facilitatorUrl?: string;
  testMode?: boolean;
  onPaymentVerified?: (payment: PaymentVerification) => void;
  onPaymentFailed?: (error: Error, req: Request) => void;
  /**
   * Ledger of spent payment authorizations. Defaults to a fresh per-middleware
   * ledger; pass one to share it between middleware instances.
   */
  ledger?: PaymentLedger;
}

export interface X402Headers {
  "x-payment": string;
  "x-payment-response"?: string;
}

/**
 * Main x402 payment middleware
 * Handles HTTP 402 Payment Required flow
 */
export function x402Middleware(options: X402MiddlewareOptions) {
  const { config, facilitatorUrl, testMode, onPaymentVerified, onPaymentFailed } = options;
  const ledger = options.ledger ?? new PaymentLedger();
  const resolvedFacilitator = facilitatorUrl || config.payment.facilitator || "https://facilitator.x402.dev";
  
  return async (req: Request, res: Response, next: NextFunction) => {
    const startTime = Date.now();
    const route = `${req.method} ${req.path}`;
    
    try {
      // Step 1: Get pricing for this route
      const pricing = getPriceForRoute(route, config);
      
      // If no pricing configured, pass through (free endpoint)
      if (!pricing) {
        return next();
      }

      // Step 2: Check for x-payment header
      const paymentHeader = req.headers["x-payment"] as string;
      
      if (!paymentHeader) {
        // No payment provided - return 402 with payment requirements
        return send402Response(res, pricing, config);
      }

      // A retry of a payment that already bought this route gets the original
      // result before re-verifying: once settled, the facilitator may (rightly)
      // reject the spent authorization.
      const claimKey = paymentKey(paymentHeader);
      const digest = headerDigest(paymentHeader);
      if (!testMode) {
        const known = ledger.lookup(claimKey, route, digest);
        if (known?.kind === "replay") return replayPaidResponse(res, known.response);
        if (known?.kind === "in_progress") return sendInProgress(res);
      }

      // Step 3: Verify the payment
      const verification = await verifyPayment({
        paymentHeader,
        expectedPrice: pricing.price,
        expectedPayTo: config.payment.wallet,
        network: config.payment.network,
        facilitatorUrl: resolvedFacilitator,
        testMode,
      });

      if (!verification.valid) {
        onPaymentFailed?.(new Error(verification.error || "Payment invalid"), req);
        return res.status(402).json({
          error: "payment_invalid",
          message: verification.error,
          required: buildPaymentRequirements(pricing, config),
        });
      }

      // Step 4: Check rate limits for this payer
      const rateLimitResult = await checkRateLimit({
        payerAddress: verification.payer,
        route,
        config,
      });

      if (!rateLimitResult.allowed) {
        return res.status(429).json({
          error: "rate_limit_exceeded",
          message: `Rate limit: ${rateLimitResult.limit} requests per ${rateLimitResult.window}`,
          retryAfter: rateLimitResult.retryAfter,
        });
      }

      // Step 5: Claim the authorization so it buys exactly one execution of
      // this route, then settle it on-chain. The resource is only released
      // after the facilitator confirms settlement.
      let txHash = verification.txHash;
      let claimed = false;
      if (!testMode) {
        const claim = ledger.claim(claimKey, route, digest);
        switch (claim.kind) {
          case "in_progress":
            return sendInProgress(res);
          case "other_resource":
            return res.status(402).json({
              error: "payment_already_used",
              message: `This payment authorization already bought ${claim.route}. Sign a new payment for ${route}.`,
              required: buildPaymentRequirements(pricing, config),
            });
          case "spent":
            return res.status(402).json({
              error: "payment_already_used",
              message: "This payment authorization has already been used. Sign a new payment.",
              required: buildPaymentRequirements(pricing, config),
            });
          case "replay":
            return replayPaidResponse(res, claim.response);
          case "claimed":
            claimed = true;
            break;
        }

        let settlement;
        try {
          settlement = await settlePayment({
            paymentHeader,
            expectedPrice: pricing.price,
            expectedPayTo: config.payment.wallet,
            network: config.payment.network,
            facilitatorUrl: resolvedFacilitator,
          });
        } catch (error) {
          ledger.release(claimKey);
          throw error;
        }

        if (!settlement.success) {
          ledger.release(claimKey);
          onPaymentFailed?.(new Error(settlement.error || "Settlement failed"), req);
          if (settlement.uncertain) {
            return res.status(502).json({
              error: "settlement_state_unknown",
              message: `The facilitator did not confirm settlement: ${settlement.error}. Retrying with the same payment is safe: its authorization nonce can be spent at most once, so it cannot be charged twice.`,
              retryable: true,
            });
          }
          return res.status(402).json({
            error: "payment_settlement_failed",
            message: settlement.error,
            required: buildPaymentRequirements(pricing, config),
          });
        }
        txHash = settlement.txHash ?? txHash;
      }

      // Step 6: Payment settled - track and continue
      onPaymentVerified?.({ ...verification, txHash });
      
      // Add payment info to request for downstream use
      (req as any).x402 = {
        payer: verification.payer,
        amount: verification.amount,
        txHash,
        timestamp: Date.now(),
      };

      // Track the request. The payment has settled, so a tracking failure
      // must not keep the buyer from the resource they paid for.
      try {
        await trackRequest({
          route,
          payer: verification.payer,
          amount: pricing.price,
          config,
          duration: Date.now() - startTime,
          txHash,
          network: config.payment.network,
        });
      } catch (error) {
        console.error("x402 request tracking failed:", error);
      }

      // Add response header with payment confirmation
      res.setHeader("x-payment-response", JSON.stringify({
        status: "accepted",
        txHash,
        balance: verification.remainingBalance,
      }));

      if (claimed) {
        const settledTx = txHash;
        captureResponse(res, ledger.maxResponseBytes, (response) => ledger.complete(claimKey, settledTx, response));
      }

      next();
    } catch (error) {
      console.error("x402 middleware error:", error);
      onPaymentFailed?.(error as Error, req);
      
      res.status(500).json({
        error: "payment_processing_error",
        message: "Failed to process payment",
      });
    }
  };
}

function sendInProgress(res: Response) {
  res.setHeader("Retry-After", "1");
  return res.status(409).json({
    error: "payment_in_progress",
    message: "This payment authorization is already being settled for another request. Retry shortly to receive its result.",
  });
}

/**
 * Serve the original result of a payment that already bought this route,
 * without running the handler (or charging) again.
 */
function replayPaidResponse(res: Response, response: CachedPaidResponse) {
  for (const [name, value] of Object.entries(response.headers)) {
    res.setHeader(name, value);
  }
  res.setHeader("x-payment-replay", "original");
  res.status(response.status);
  res.end(response.body);
}

/**
 * Record what the downstream handler sends, so a retry of the same payment can
 * be answered with it. Bodies over maxBytes are not kept. Calls onDone once,
 * with the response when it finished normally, or undefined when it was too
 * large, the connection closed early, or res cannot be observed.
 */
function captureResponse(
  res: Response,
  maxBytes: number,
  onDone: (response?: CachedPaidResponse) => void,
) {
  if (typeof res.on !== "function" || typeof res.write !== "function" || typeof res.end !== "function") {
    onDone(undefined);
    return;
  }

  const chunks: Buffer[] = [];
  let size = 0;
  let overflow = false;
  let done = false;

  const add = (chunk: unknown, encoding: unknown) => {
    if (overflow || chunk == null || typeof chunk === "function") return;
    const buf = Buffer.isBuffer(chunk)
      ? chunk
      : chunk instanceof Uint8Array
        ? Buffer.from(chunk)
        : Buffer.from(String(chunk), typeof encoding === "string" ? (encoding as BufferEncoding) : "utf8");
    size += buf.length;
    if (size > maxBytes) {
      overflow = true;
      chunks.length = 0;
      return;
    }
    chunks.push(buf);
  };

  const originalWrite = res.write.bind(res) as (...args: unknown[]) => boolean;
  const originalEnd = res.end.bind(res) as (...args: unknown[]) => Response;
  const patchable = res as unknown as {
    write: (...args: unknown[]) => boolean;
    end: (...args: unknown[]) => Response;
  };
  patchable.write = (...args: unknown[]) => {
    add(args[0], args[1]);
    return originalWrite(...args);
  };
  patchable.end = (...args: unknown[]) => {
    add(args[0], args[1]);
    return originalEnd(...args);
  };

  const finish = (response?: CachedPaidResponse) => {
    if (done) return;
    done = true;
    onDone(response);
  };

  res.on("finish", () => {
    if (overflow) return finish(undefined);
    const headers: Record<string, string | string[]> = {};
    for (const [name, value] of Object.entries(res.getHeaders())) {
      if (value === undefined) continue;
      headers[name] = Array.isArray(value) ? value : String(value);
    }
    finish({ status: res.statusCode, headers, body: Buffer.concat(chunks) });
  });
  res.on("close", () => finish(undefined));
}

/**
 * Send HTTP 402 Payment Required response
 */
function send402Response(
  res: Response,
  pricing: PricingMatch,
  config: X402Config
) {
  const requirements = buildPaymentRequirements(pricing, config);
  
  res.status(402).json({
    error: "payment_required",
    message: "This endpoint requires payment",
    ...requirements,
  });
}

/**
 * Build payment requirements object for 402 response
 */
function buildPaymentRequirements(pricing: PricingMatch, config: X402Config) {
  return {
    accepts: {
      scheme: "exact",
      network: config.payment.network,
      maxAmountRequired: pricing.price,
      resource: pricing.route || "*",
      description: pricing.description || `API access: ${pricing.price}`,
      mimeType: "application/json",
      payTo: config.payment.wallet,
      maxTimeoutSeconds: 60,
      asset: `eip155:${getChainId(config.payment.network)}/erc20:${getTokenAddress(config.payment.network, config.payment.token)}`,
      extra: {
        name: config.name,
        version: config.version,
      },
    },
    x402Version: 1,
  };
}

function getChainId(network: string): number {
  const chains: Record<string, number> = {
    "eip155:1": 1,
    "eip155:8453": 8453,
    "eip155:84532": 84532,
    "eip155:42161": 42161,
    "eip155:137": 137,
  };
  return chains[network] || 84532;
}

function getTokenAddress(network: string, _token: string): string {
  // USDC addresses by network
  const usdc: Record<string, string> = {
    "eip155:1": "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
    "eip155:8453": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    "eip155:84532": "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    "eip155:42161": "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    "eip155:137": "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
  };
  return usdc[network] || usdc["eip155:84532"];
}

/**
 * Create middleware that allows certain routes to be free
 */
export function x402WithFreeRoutes(
  options: X402MiddlewareOptions,
  freeRoutes: string[]
) {
  const middleware = x402Middleware(options);
  
  return (req: Request, res: Response, next: NextFunction) => {
    const route = `${req.method} ${req.path}`;
    
    // Check if this route is free
    for (const freeRoute of freeRoutes) {
      if (matchRoute(route, freeRoute)) {
        return next();
      }
    }
    
    return middleware(req, res, next);
  };
}

function matchRoute(actual: string, pattern: string): boolean {
  // Convert pattern to regex
  const regex = new RegExp(
    "^" + pattern.replace(/\*/g, ".*").replace(/\//g, "\\/") + "$"
  );
  return regex.test(actual);
}
