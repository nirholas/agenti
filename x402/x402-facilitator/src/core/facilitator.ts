import type { Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { base, baseSepolia, mainnet, arbitrum, arbitrumSepolia } from 'viem/chains';
import { createPublicClient, createWalletClient, http } from 'viem';
import type { PublicClient, WalletClient } from 'viem';

import type {
  Address,
  FacilitatorConfig,
  SettleResponse,
  SupportedChainId,
  VerifyResponse,
  X402Payment,
  X402PaymentV1,
  PaymentRequirements,
  PermitAuthorization,
  SettlementStep,
  VerifyResult,
} from '../types/index.js';
import { ERC20_TRANSFER_WITH_AUTHORIZATION_ABI, ERC20_PERMIT_ABI } from '../abi/erc20-permit.js';
import { verifyPaymentForRequirements } from './verifier.js';
import { logger } from '../utils/logger.js';
import { metrics } from '../utils/metrics.js';

/**
 * Map SupportedChainId → viem chain object.
 */
function getViemChain(chainId: SupportedChainId) {
  switch (chainId) {
    case 1: return mainnet;
    case 8453: return base;
    case 84532: return baseSepolia;
    case 42161: return arbitrum;
    case 421614: return arbitrumSepolia;
    default: throw new Error(`Unknown chain: ${chainId}`);
  }
}

/**
 * Decompose a 65-byte EIP-712 signature (0x-prefixed) into v, r, s.
 */
function decomposeSignature(signature: Hex): { v: number; r: Hex; s: Hex } {
  const sig = signature.slice(2);
  if (sig.length !== 130) {
    throw new Error(`Invalid signature length: expected 130 hex chars, got ${sig.length}`);
  }
  const r = `0x${sig.slice(0, 64)}` as Hex;
  const s = `0x${sig.slice(64, 128)}` as Hex;
  let v = parseInt(sig.slice(128, 130), 16);
  if (v < 27) v += 27;
  return { v, r, s };
}

/**
 * The flat v1 shape settle() executes. The settle route flattens v2 payloads
 * into it, so x402Version may be absent.
 */
export type SettlementPayment = Omit<X402PaymentV1, 'x402Version'> & { x402Version?: 1 };

/**
 * Facilitator — orchestrates payment verification and on-chain settlement.
 */
export class Facilitator {
  private walletClients: Map<SupportedChainId, WalletClient> = new Map();
  private publicClients: Map<SupportedChainId, PublicClient> = new Map();
  private readonly address: Address;
  private inflightNonces: Set<string> = new Set();

  constructor(config: FacilitatorConfig) {
    const account = privateKeyToAccount(config.privateKey);
    this.address = account.address;

    for (const chain of config.chains) {
      const viemChain = getViemChain(chain.chainId);

      this.walletClients.set(
        chain.chainId,
        createWalletClient({ account, chain: viemChain, transport: http(chain.rpcUrl) }),
      );
      this.publicClients.set(
        chain.chainId,
        createPublicClient({ chain: viemChain, transport: http(chain.rpcUrl) }) as PublicClient,
      );
    }
  }

  getAddress(): Address {
    return this.address;
  }

  /**
   * Verify a payment against the resource server's requirements without
   * settling. Requirements are mandatory: without them there is nothing to bind
   * the payment to (recipient, amount, asset, chain), so the call fails closed.
   */
  async verify(
    payment: X402Payment,
    requirements: PaymentRequirements,
  ): Promise<VerifyResponse> {
    const start = Date.now();

    try {
      const result: VerifyResult = !requirements
        ? { valid: false, reason: 'Payment requirements are required' }
        : this.checkPermitSpender(payment) ?? await verifyPaymentForRequirements(payment, requirements);

      metrics.verifyRequests.inc({ valid: String(result.valid) });
      metrics.verifyLatency.observe(Date.now() - start);

      if (!result.valid) {
        logger.info({ reason: result.reason }, 'Payment verification failed');
        return { valid: false, isValid: false, invalidReason: result.reason ?? 'Unknown' };
      }

      return { valid: true, isValid: true, payer: result.signer as Address };
    } catch (error: unknown) {
      metrics.verifyErrors.inc();
      const message = error instanceof Error ? error.message : 'Unknown error';
      logger.error({ error: message }, 'Verification threw');
      return { valid: false, isValid: false, invalidReason: `Verification error: ${message}` };
    }
  }

  /**
   * An EIP-2612 settlement calls transferFrom as this facilitator, so the permit
   * must name this facilitator as spender. Otherwise the permit would be mined
   * (spending the payer's nonce) and transferFrom would then revert.
   */
  private checkPermitSpender(payment: X402Payment): VerifyResult | null {
    if (payment.x402Version === 2 || payment.scheme !== 'eip2612' || !payment.permit) return null;
    if (payment.permit.spender.toLowerCase() !== this.address.toLowerCase()) {
      return { valid: false, reason: 'Permit spender is not this facilitator' };
    }
    return null;
  }

  /** Whether the owner's on-chain permit nonce has moved past the signed one. */
  private async permitNonceConsumed(
    publicClient: PublicClient,
    token: Address,
    permit: PermitAuthorization,
  ): Promise<boolean> {
    const onChainNonce = await publicClient.readContract({
      address: token,
      abi: ERC20_PERMIT_ABI,
      functionName: 'nonces',
      args: [permit.owner],
    }) as bigint;
    return onChainNonce > permit.nonce;
  }

  /**
   * Verify and settle a payment on-chain. A failure response says which step
   * failed and whether the payer's signed nonce was spent (see SettleResponse).
   */
  async settle(
    payment: SettlementPayment,
    requirements: PaymentRequirements,
  ): Promise<SettleResponse> {
    const start = Date.now();
    // Same scheme rule as the verifier, so settlement executes exactly what was verified.
    const permit = payment.scheme === 'eip2612' ? payment.permit : undefined;
    const nonceKey = permit
      ? `${payment.chainId}:permit:${permit.owner.toLowerCase()}:${permit.nonce}`
      : `${payment.chainId}:${payment.authorization.from.toLowerCase()}:${payment.authorization.nonce}`;

    if (this.inflightNonces.has(nonceKey)) {
      return { success: false, errorReason: 'Settlement already in progress for this nonce' };
    }

    this.inflightNonces.add(nonceKey);

    let step: SettlementStep = permit ? 'permit' : 'transfer';
    let permitHash: Hex | undefined;
    let permitMined = false;
    let txHash: Hex | undefined;

    try {
      // Step 1: Verify
      const verification = await this.verify(payment as X402Payment, requirements);
      if (!verification.isValid) {
        metrics.settleRejected.inc();
        return {
          success: false,
          failedStep: 'verify',
          errorReason: `Verification failed: ${'invalidReason' in verification ? verification.invalidReason : 'Unknown'}`,
        };
      }

      // Step 2: Settle on-chain
      const walletClient = this.walletClients.get(payment.chainId);
      const publicClient = this.publicClients.get(payment.chainId);
      if (!walletClient || !publicClient) {
        return { success: false, errorReason: `Unsupported chain: ${payment.chainId}` };
      }

      const { v, r, s } = decomposeSignature(payment.signature);

      if (permit) {
        // EIP-2612: permit() + transferFrom() in two transactions
        permitHash = await (walletClient as any).writeContract({
          address: payment.token,
          abi: ERC20_PERMIT_ABI,
          functionName: 'permit',
          args: [permit.owner, permit.spender, permit.value, permit.deadline, v, r, s],
        }) as Hex;

        // Wait for permit to confirm before transferFrom
        const permitReceipt = await publicClient.waitForTransactionReceipt({
          hash: permitHash,
          confirmations: 1,
          timeout: 60_000,
        });

        if (permitReceipt.status !== 'success') {
          metrics.settleFailed.inc({ chainId: String(payment.chainId) });
          const nonceConsumed = await this.permitNonceConsumed(publicClient, payment.token, permit);
          logger.warn({ permitHash, chainId: payment.chainId, nonceConsumed }, 'Permit tx reverted');
          return {
            success: false,
            errorReason: 'Permit transaction reverted on-chain',
            failedStep: 'permit',
            permitTransaction: permitHash,
            nonceConsumed,
          };
        }

        permitMined = true;
        step = 'transfer';
        logger.info({ permitHash, chainId: payment.chainId }, 'Permit tx confirmed');

        txHash = await (walletClient as any).writeContract({
          address: payment.token,
          abi: ERC20_PERMIT_ABI,
          functionName: 'transferFrom',
          args: [permit.owner, permit.to, permit.value],
        }) as Hex;
      } else {
        // EIP-3009: single transferWithAuthorization call
        txHash = await (walletClient as any).writeContract({
          address: payment.token,
          abi: ERC20_TRANSFER_WITH_AUTHORIZATION_ABI,
          functionName: 'transferWithAuthorization',
          args: [
            payment.authorization.from,
            payment.authorization.to,
            payment.authorization.value,
            payment.authorization.validAfter,
            payment.authorization.validBefore,
            payment.authorization.nonce,
            v,
            r,
            s,
          ],
        }) as Hex;
      }

      logger.info({ txHash, chainId: payment.chainId }, 'Settlement tx submitted');

      const receipt = await publicClient.waitForTransactionReceipt({
        hash: txHash!,
        confirmations: 1,
        timeout: 60_000,
      });

      if (receipt.status === 'success') {
        metrics.settleSuccess.inc({ chainId: String(payment.chainId) });
        metrics.settleLatency.observe(Date.now() - start);
        return {
          success: true,
          transaction: txHash!,
          network: this.getNetworkForChain(payment.chainId),
          payer: permit ? permit.owner : payment.authorization.from,
          ...(permitHash ? { permitTransaction: permitHash } : {}),
        };
      }

      metrics.settleFailed.inc({ chainId: String(payment.chainId) });
      return {
        success: false,
        errorReason: permit
          ? 'transferFrom reverted on-chain after the permit was mined'
          : 'Transaction reverted on-chain',
        failedStep: 'transfer',
        transaction: txHash!,
        ...(permitHash ? { permitTransaction: permitHash } : {}),
        // A reverted transferWithAuthorization rolls its nonce back; a mined
        // permit has spent the permit nonce whatever transferFrom did.
        nonceConsumed: Boolean(permit),
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unknown settlement error';
      logger.error({ error: message, step, permitHash, txHash }, 'Settlement failed');
      metrics.settleFailed.inc({ chainId: String(payment.chainId) });
      // Known only when nothing was submitted (false) or the permit was mined
      // (true); a submitted transaction with no receipt is left unknown.
      const nonceConsumed = permitMined ? true : (permit ? permitHash : txHash) ? undefined : false;
      return {
        success: false,
        errorReason: message,
        failedStep: step,
        ...(txHash ? { transaction: txHash } : {}),
        ...(permitHash ? { permitTransaction: permitHash } : {}),
        ...(nonceConsumed === undefined ? {} : { nonceConsumed }),
      };
    } finally {
      this.inflightNonces.delete(nonceKey);
    }
  }

  private getNetworkForChain(chainId: SupportedChainId): string {
    const names: Record<SupportedChainId, string> = {
      1: 'ethereum',
      8453: 'base',
      84532: 'base-sepolia',
      42161: 'arbitrum',
      421614: 'arbitrum-sepolia',
    };
    return names[chainId] ?? 'unknown';
  }
}
