import { x402Client } from '@x402/core/client'
import { x402Facilitator } from '@x402/core/facilitator'
import { x402ResourceServer, type FacilitatorClient } from '@x402/core/server'
import type { Network } from '@x402/core/types'
import { toClientEvmSigner, toFacilitatorEvmSigner } from '@x402/evm'
import { AuthCaptureEvmScheme as ClientScheme } from '@x402/evm/auth-capture/client'
import { AuthCaptureEvmScheme as FacilitatorScheme } from '@x402/evm/auth-capture/facilitator'
import { AuthCaptureEvmScheme as ServerScheme, type AuthCaptureLifecycleManager, type AuthorizedPaymentStorage } from '@x402/evm/auth-capture/server'
import { wrapFetchWithPayment } from '@x402/fetch'
import { createWalletClient, http, nonceManager, publicActions, zeroAddress } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import type { EVMWallet } from '@agenti/core'
import { assertChain, atomic, readerFor } from '../common.js'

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
  /** Route `extra`: how long the seller has to capture, and to refund, counted from each 402. */
  extra(terms: { captureWithinSeconds: number; refundWithinSeconds: number }): Record<string, unknown>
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
    extra({ captureWithinSeconds, refundWithinSeconds }) {
      if (captureWithinSeconds <= 0 || refundWithinSeconds < captureWithinSeconds) {
        throw new Error('The refund window must not end before the capture window')
      }
      return {
        authCaptureEscrow: AUTH_CAPTURE_ESCROW,
        operatorType: 'delegated',
        paymentFlow: 'escrow',
        captureMode: 'deferred',
        // Relative, so each payment gets its own deadlines counted from its 402.
        captureDeadlineSeconds: captureWithinSeconds,
        refundDeadlineSeconds: refundWithinSeconds,
        minFeeBps: 0,
        maxFeeBps: 0,
        feeRecipient: zeroAddress,
      }
    },
  }
}

/**
 * `fetch` for the buyer's side. Pays auth-capture routes up to `maxAmount` per
 * request, in one token on one network, and refuses capture windows longer
 * than `maxCaptureWindowSeconds` because the money cannot be reclaimed earlier.
 */
export function createAuthCaptureFetch(options: {
  wallet: EVMWallet
  network: `eip155:${number}`
  token: `0x${string}`
  /** Atomic units. */
  maxAmount: bigint
  maxCaptureWindowSeconds: number
}): (input: string | URL, init?: RequestInit) => Promise<Response> {
  const scheme = new ClientScheme(toClientEvmSigner(privateKeyToAccount(options.wallet.privateKey)), {
    maxCaptureWindowSeconds: options.maxCaptureWindowSeconds,
  })
  const client = new x402Client()
    .setSpendControls(false)
    .register(options.network as Network, scheme)
    .registerPolicy((_version, accepts) =>
      accepts.filter(
        (accept) =>
          accept.scheme === 'auth-capture' &&
          accept.network === options.network &&
          accept.asset.toLowerCase() === options.token.toLowerCase() &&
          atomic(accept.amount) <= options.maxAmount &&
          accept.extra?.['maxFeeBps'] === 0,
      ),
    )
  return wrapFetchWithPayment(fetch, client)
}
