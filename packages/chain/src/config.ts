import { prepareChainConfig } from '@arbitrum/chain-sdk'
import type { ChainConfig } from '@arbitrum/chain-sdk'
import { defineChain, isAddress } from 'viem'
import type { Address, Chain } from 'viem'

/** Not in the ethereum-lists/chains registry on 2026-12-15. Register it there before a public launch. */
export const AGENTI_CHAIN_ID = 402402

export const DEVNET_RPC_URL = 'http://127.0.0.1:18547'

/** ArbOS version the genesis block starts at. Must be one the pinned Nitro image supports. */
export const ARBOS_VERSION = 51

/** Block interval of the sequencer. A payment is confirmed by the sequencer within one block. */
export const BLOCK_INTERVAL_MS = 100

/**
 * The chain's genesis configuration.
 *
 * AnyTrust (DataAvailabilityCommittee) is what makes fees small: transaction data goes to a committee
 * instead of the parent chain, and only a certificate is posted. The price is an extra trust assumption,
 * stated in the README.
 */
export function agentiChainConfig(owner: Address, chainId: number = AGENTI_CHAIN_ID): ChainConfig {
  if (!isAddress(owner)) throw new Error(`Chain owner ${String(owner)} is not an address`)
  return prepareChainConfig({
    chainId,
    arbitrum: { InitialChainOwner: owner, DataAvailabilityCommittee: true, InitialArbOSVersion: ARBOS_VERSION },
  })
}

/** viem chain for the local devnet. There is no public Agenti Chain network yet, so none is exported. */
export const agentiDevnet: Chain = defineChain({
  id: AGENTI_CHAIN_ID,
  name: 'Agenti Chain (local devnet)',
  network: 'agenti-devnet',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [DEVNET_RPC_URL] }, public: { http: [DEVNET_RPC_URL] } },
  testnet: true,
})
