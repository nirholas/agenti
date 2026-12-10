import { generateEVMWallet, generateSolanaWallet, walletFromKeys } from '@agenti/core'
import type { AgentiWallet, Balance, Invoice, Chain } from '@agenti/core'
import { pay } from './pay.js'
import type { PayOptions } from './pay.js'
import { getBalances } from './balance.js'
import { createInvoice } from './receive.js'

export interface AgentiConfig {
  evm?: { privateKey: `0x${string}` }
  solana?: { privateKey: Uint8Array }
  wallet?: AgentiWallet
  heliusApiKey?: string
}

export interface AgentiInstance {
  wallet: AgentiWallet
  pay(url: string, options?: PayOptions): Promise<Response>
  balance(): Promise<Balance[]>
  receive(params: { amount: number; token: string; chain: Chain }): Promise<Invoice>
}

/**
 * Builds the wallet from whichever keys the caller supplied. A half that has no
 * key is generated fresh, so a Solana-only config keeps its Solana key (and its
 * invoice address) instead of silently switching to a throwaway wallet.
 */
function walletFromConfig(config: AgentiConfig): AgentiWallet {
  const evmKey = config.evm?.privateKey
  const solanaKey = config.solana?.privateKey
  if (evmKey) return walletFromKeys(evmKey, solanaKey)
  const evm = generateEVMWallet()
  if (solanaKey) return { evm, solana: walletFromKeys(evm.privateKey, solanaKey).solana }
  return { evm, solana: generateSolanaWallet() }
}

export function agenti(config: AgentiConfig = {}): AgentiInstance {
  const wallet = config.wallet ?? walletFromConfig(config)

  return {
    wallet,

    pay(url, options) {
      return pay(url, wallet.evm, wallet.solana, options)
    },

    balance() {
      return getBalances(wallet.evm.address, wallet.solana.address, config.heliusApiKey)
    },

    receive(params) {
      return Promise.resolve(createInvoice({ ...params, wallet }))
    },
  }
}
