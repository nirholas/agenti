import { x402Facilitator } from '@x402/core/facilitator'
import type { FacilitatorClient } from '@x402/core/server'
import type { Network } from '@x402/core/types'
import { toFacilitatorEvmSigner } from '@x402/evm'
import { AuthCaptureEvmScheme as FacilitatorScheme } from '@x402/evm/auth-capture/facilitator'
import { AuthCaptureEvmScheme as ServerScheme, type AuthCaptureLifecycleManager, type AuthorizedPaymentStorage } from '@x402/evm/auth-capture/server'
import { x402ResourceServer } from '@x402/core/server'
import { createWalletClient, http, nonceManager, publicActions } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import type { EVMWallet } from '@agenti/core'
import { assertChain, readerFor } from '../common.js'

/**
 * Escrow without deploying anything: the official x402 `auth-capture` scheme.
 *
 * A buyer's payment is authorized into Base's commerce-payments escrow. The
 * seller later captures it, voids it, or refunds it. If the seller does
 * nothing before the capture deadline, the buyer can take the money back.
 *
 * The difference from `Escrow`: here the seller's side decides, within limits
 * the buyer signed. Use `Escrow` when a verifier that is not the seller must
 * decide.
 */

/** AuthCaptureEscrow v1.1, from the x402 auth-capture EVM specification. */
export const AUTH_CAPTURE_ESCROW = '0xf96815976523E00e65Be8f34cA5e64b4f41EB19c' as const

/** Networks where the escrow had code when this was written (2026-12-15). {@link createAuthCaptureSeller} checks again. */
export const AUTH_CAPTURE_NETWORKS = ['eip155:8453', 'eip155:84532'] as const

export interface AuthCaptureSeller {
  /** Pass this to an x402 middleware, with `scheme: 'auth-capture'` routes whose `extra` is {@link extra}. */
  server: x402ResourceServer
  /** Captures, voids and refunds authorized payments by their hash. */
  payments: AuthCaptureLifecycleManager
  /** Route `extra` for one payment: deadlines, and the operator this facilitator submits from. */
  extra(terms: { captureWithinSeconds: number; refundWithinSeconds: number; now?: number }): Record<string, unknown>
}

export async function createAuthCaptureSeller(options: {
  network: `eip155:${number}`
  rpcUrl: string
  /** Pays the gas and is the on-chain operator of the escrowed payments. */
  operator: EVMWallet
  /** Signs the seller's capture, void and refund decisions. Holds no money. */
  authorizer: EVMWallet
  /** Where authorized payments are remembered. Omit only for tests: a forgotten payment cannot be captured. */
  storage?: AuthorizedPaymentStorage
}): Promise<AuthCaptureSeller> {
  const connection = { chainId: Number(options.network.slice('eip155:'.length)), rpcUrl: options.rpcUrl }
  const reader = readerFor(connection)
  await assertChain(reader, connection.chainId)
  if (!(await reader.getCode({ address: AUTH_CAPTURE_ESCROW }))) {
    throw new Error(`The auth-capture escrow is not deployed on ${options.network}`)
  }
  const account = privateKeyToAccount(options.operator.privateKey, { nonceManager })
  const client = createWalletClient({ account, chain: reader.chain, transport: http(options.rpcUrl) }).extend(publicActions)
  const facilitator = new x402Facilitator().register(
    options.network as Network,
    new FacilitatorScheme(
      toFacilitatorEvmSigner({
        address: account.address,
        getCode: (args) => client.getCode(args),
        readContract: (args) => client.readContract(args as Parameters<typeof client.readContract>[0]),
        verifyTypedData: (args) => client.verifyTypedData(args as Parameters<typeof client.verifyTypedData>[0]),
        writeContract: (args) => client.writeContract(args as Parameters<typeof client.writeContract>[0]),
        sendTransaction: (args) => client.sendTransaction(args as Parameters<typeof client.sendTransaction>[0]),
        waitForTransactionReceipt: (args) => client.waitForTransactionReceipt(args),
      }),
    ),
  )
  const facilitatorClient: FacilitatorClient = {
    verify: (payload, requirements) => facilitator.verify(payload, requirements),
    settle: (payload, requirements) => facilitator.settle(payload, requirements),
    getSupported: async () => facilitator.getSupported() as Awaited<ReturnType<FacilitatorClient['getSupported']>>,
  }
  const authorizer = privateKeyToAccount(options.authorizer.privateKey)
  const scheme = new ServerScheme({
    receiverAuthorizerSigner: {
      address: authorizer.address,
      signTypedData: (params) => authorizer.signTypedData(params as Parameters<typeof authorizer.signTypedData>[0]),
    },
    ...(options.storage ? { storage: options.storage } : {}),
  })
  return {
    server: new x402ResourceServer(facilitatorClient).register(options.network as Network, scheme),
    payments: scheme.createLifecycleManager(facilitatorClient),
    extra({ captureWithinSeconds, refundWithinSeconds, now = Math.floor(Date.now() / 1000) }) {
      if (refundWithinSeconds < captureWithinSeconds) throw new Error('The refund window must not end before the capture window')
      return {
        authCaptureEscrow: AUTH_CAPTURE_ESCROW,
        captureAuthorizer: account.address,
        receiverAuthorizer: authorizer.address,
        operatorType: 'delegated',
        paymentFlow: 'escrow',
        captureMode: 'deferred',
        captureDeadline: now + captureWithinSeconds,
        refundDeadline: now + refundWithinSeconds,
        minFeeBps: 0,
        maxFeeBps: 0,
        feeRecipient: account.address,
        assetTransferMethod: 'eip3009',
      }
    },
  }
}
