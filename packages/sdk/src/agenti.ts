import { generateEVMWallet, generateSolanaWallet, walletFromKeys } from '@agenti/core'
import type { AgentiWallet, Balance, Invoice, Chain } from '@agenti/core'
import { pay } from './pay.js'
import type { PayOptions } from './pay.js'
import { getBalances } from './balance.js'
import { getAllBalances } from './balances.js'
import type { BalanceReport, GetAllBalancesOptions } from './balances.js'
import { createInvoice } from './receive.js'
import { parsePayTarget } from './names.js'
import { send } from './send.js'
import type { SendParams, SendResult } from './send.js'
import { sendGasless } from './gasless.js'
import type { GaslessSendParams } from './gasless.js'
import { payWithAnyToken } from './fund.js'
import type { AnyTokenOptions, AnyTokenResult } from './fund.js'

export interface AgentiConfig {
  evm?: { privateKey: `0x${string}` }
  solana?: { privateKey: Uint8Array }
  wallet?: AgentiWallet
  heliusApiKey?: string
}

export interface AgentiInstance {
  wallet: AgentiWallet
  /**
   * Fetches an http(s) URL and pays its 402, if it asks for one.
   */
  pay(url: string, options?: PayOptions): Promise<Response>
  /**
   * Sends money to an address, a .eth name or a .sol name.
   * `agent.pay('agent.eth', { amount: '5', token: 'USDC', chain: 'base' })`
   */
  pay(recipient: string, options: Omit<SendParams, 'to'>): Promise<SendResult>
  /** Pays a URL, converting another token to USDC first when the wallet is short. */
  payWithAnyToken(url: string, options: AnyTokenOptions): Promise<AnyTokenResult>
  /** Sends money, paying gas from this wallet. */
  send(params: SendParams): Promise<SendResult>
  /** Sends a token through an x402 facilitator, which pays the gas. */
  sendGasless(params: GaslessSendParams): Promise<SendResult>
  /** USDC on Base and SOL. For every chain at once, see `balances()`. */
  balance(): Promise<Balance[]>
  /** Balances on every chain in the registry, with unreadable chains listed. */
  balances(options?: Omit<GetAllBalancesOptions, 'evmAddress' | 'solanaAddress'>): Promise<BalanceReport>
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

/**
 * Routes `agent.pay()` by what the target is. The two forms take different
 * options, and mixing them up is an error: paying a URL with `amount`, or a
 * person without one, would do something the caller did not mean.
 */
function payTarget(
  wallet: AgentiWallet,
  target: string,
  options: PayOptions | Omit<SendParams, 'to'> | undefined,
): Promise<Response> | Promise<SendResult> {
  const { kind } = parsePayTarget(target)
  const hasAmount = options !== undefined && 'amount' in options && options.amount !== undefined
  if (kind === 'url') {
    if (hasAmount) throw new Error(`${target} sets its own price. Use maxAmount to cap it, not amount.`)
    return pay(target, wallet.evm, wallet.solana, options as PayOptions | undefined)
  }
  if (!hasAmount) throw new Error(`Say how much to send to ${target}: pay('${target}', { amount: '1', token: 'USDC' })`)
  return send(wallet, { ...(options as Omit<SendParams, 'to'>), to: target })
}

export function agenti(config: AgentiConfig = {}): AgentiInstance {
  const wallet = config.wallet ?? walletFromConfig(config)

  return {
    wallet,

    pay: (async (target: string, options?: PayOptions | Omit<SendParams, 'to'>) =>
      payTarget(wallet, target, options)) as AgentiInstance['pay'],

    payWithAnyToken: (url, options) => payWithAnyToken(url, wallet, options),
    send: (params) => send(wallet, params),
    sendGasless: (params) => sendGasless(wallet, params),

    balance() {
      return getBalances(wallet.evm.address, wallet.solana.address, config.heliusApiKey)
    },

    balances(options) {
      return getAllBalances({ ...options, evmAddress: wallet.evm.address, solanaAddress: wallet.solana.address })
    },

    receive(params) {
      return Promise.resolve(createInvoice({ ...params, wallet }))
    },
  }
}
