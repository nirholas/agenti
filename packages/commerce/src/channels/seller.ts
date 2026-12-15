import { createKeyPairSignerFromBytes } from '@solana/kit'
import { x402Facilitator } from '@x402/core/facilitator'
import { x402ResourceServer, type FacilitatorClient } from '@x402/core/server'
import type { Network } from '@x402/core/types'
import { toFacilitatorEvmSigner, type AuthorizerSigner } from '@x402/evm'
import { BatchSettlementEvmScheme as EvmFacilitatorScheme } from '@x402/evm/batch-settlement/facilitator'
import { BatchSettlementEvmScheme as EvmServerScheme, type BatchSettlementChannelManager } from '@x402/evm/batch-settlement/server'
import { FileChannelStorage } from '@x402/evm/batch-settlement/server/file-storage'
import { toFacilitatorSvmSigner } from '@x402/svm'
import { BatchSvmScheme as SvmFacilitatorScheme } from '@x402/svm/batch-settlement/facilitator'
import { BatchSvmScheme as SvmServerScheme, type BatchChannelManager, type ChannelStore } from '@x402/svm/batch-settlement/server'
import { createWalletClient, http, nonceManager, publicActions } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import type { AgentiWallet, EVMWallet, SolanaWallet } from '@agenti/core'
import { readerFor } from '../common.js'

/** The seller keeps the only copy of the newest vouchers, so production use needs durable storage. */
interface ChannelSellerBase {
  facilitator: FacilitatorClient
  /** How long a buyer must wait to leave without the seller's help, in seconds. Claim well within it. Default 86400. */
  withdrawDelaySeconds?: number
}

export interface EvmChannelSellerOptions extends ChannelSellerBase {
  network: `eip155:${number}`
  receiver: `0x${string}`
  token: `0x${string}`
  /** Signs claims and refunds for this seller. Holds no money. */
  authorizer: EVMWallet
  /** Folder for channel state and vouchers. Omit only for tests: vouchers lost on restart are money lost. */
  storageDir?: string
}

export interface SolanaChannelSellerOptions extends ChannelSellerBase {
  network: `solana:${string}`
  authorizer: SolanaWallet
  rpcUrl: string
  /** Durable store for channel state and vouchers. Omit only for tests. */
  store?: ChannelStore
}

export interface ChannelSeller<Manager> {
  /** Pass this to `@x402/express`, `@x402/hono` or any other x402 middleware, with `scheme: 'batch-settlement'` routes. */
  server: x402ResourceServer
  /**
   * Redeems vouchers. One claim covers many channels, which is how thousands
   * of small payments settle in one transaction.
   */
  manager: Manager
}

export function createEvmChannelSeller(options: EvmChannelSellerOptions): ChannelSeller<BatchSettlementChannelManager> {
  const network = options.network as Network
  const scheme = new EvmServerScheme(options.receiver, {
    receiverAuthorizerSigner: authorizerFor(options.authorizer),
    withdrawDelay: options.withdrawDelaySeconds ?? 86_400,
    ...(options.storageDir ? { storage: new FileChannelStorage({ directory: options.storageDir }) } : {}),
  })
  return {
    server: new x402ResourceServer(options.facilitator).register(network, scheme),
    manager: scheme.createChannelManager(options.facilitator, network, options.token),
  }
}

export async function createSolanaChannelSeller(options: SolanaChannelSellerOptions): Promise<ChannelSeller<BatchChannelManager>> {
  const network = options.network as Network
  const scheme = new SvmServerScheme({
    receiverAuthorizer: await createKeyPairSignerFromBytes(options.authorizer.privateKey),
    withdrawDelay: options.withdrawDelaySeconds ?? 86_400,
    ...(options.store ? { store: options.store } : {}),
  })
  return {
    server: new x402ResourceServer(options.facilitator).register(network, scheme),
    manager: scheme.createChannelManager(options.facilitator, network, { rpcUrl: options.rpcUrl }),
  }
}

/**
 * A facilitator for channels that runs in this process, so a seller can settle
 * without a third party. `wallet` pays the gas for deposits, claims and
 * refunds. To use hosted facilitators instead, pass a `FacilitatorRouter`.
 */
export async function createChannelFacilitator(options: {
  network: string
  rpcUrl: string
  wallet: Partial<Pick<AgentiWallet, 'evm' | 'solana'>>
}): Promise<FacilitatorClient> {
  const { network, rpcUrl, wallet } = options
  const facilitator = new x402Facilitator()
  if (network.startsWith('eip155:')) {
    if (!wallet.evm) throw new Error(`Settling on ${network} needs an EVM wallet`)
    const connection = { chainId: Number(network.slice('eip155:'.length)), rpcUrl }
    const account = privateKeyToAccount(wallet.evm.privateKey, { nonceManager })
    const client = createWalletClient({ account, chain: readerFor(connection).chain, transport: http(rpcUrl) }).extend(publicActions)
    const signer = toFacilitatorEvmSigner({
      address: account.address,
      getCode: (args) => client.getCode(args),
      readContract: (args) => client.readContract(args as Parameters<typeof client.readContract>[0]),
      verifyTypedData: (args) => client.verifyTypedData(args as Parameters<typeof client.verifyTypedData>[0]),
      writeContract: (args) => client.writeContract(args as Parameters<typeof client.writeContract>[0]),
      sendTransaction: (args) => client.sendTransaction(args as Parameters<typeof client.sendTransaction>[0]),
      waitForTransactionReceipt: (args) => client.waitForTransactionReceipt(args),
    })
    facilitator.register(network as Network, new EvmFacilitatorScheme(signer))
  } else if (network.startsWith('solana:')) {
    if (!wallet.solana) throw new Error(`Settling on ${network} needs a Solana wallet`)
    const signer = await createKeyPairSignerFromBytes(wallet.solana.privateKey)
    facilitator.register(network as Network, new SvmFacilitatorScheme(toFacilitatorSvmSigner(signer, { defaultRpcUrl: rpcUrl })))
  } else {
    throw new Error(`Channels are not available on ${network}`)
  }
  return {
    verify: (payload, requirements) => facilitator.verify(payload, requirements),
    settle: (payload, requirements) => facilitator.settle(payload, requirements),
    getSupported: async () => facilitator.getSupported() as Awaited<ReturnType<FacilitatorClient['getSupported']>>,
  }
}

function authorizerFor(wallet: EVMWallet): AuthorizerSigner {
  const account = privateKeyToAccount(wallet.privateKey)
  return {
    address: account.address,
    signTypedData: (params) => account.signTypedData(params as Parameters<typeof account.signTypedData>[0]),
  }
}
