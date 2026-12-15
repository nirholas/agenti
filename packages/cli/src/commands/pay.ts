import { x402HTTPClient } from '@x402/core/client'
import type { PaymentRequired, PaymentRequirements } from '@x402/core/types'
import { createAgentiX402Client, pay } from '@agenti/sdk'
import { findChain, fromAtomic, toAtomic } from '@agenti/core'
import type { ChainInfo, TokenInfo } from '@agenti/core'
import { confirm, selectWallet } from '../wallet/session.js'
import type { SelectedWallet, Session } from '../wallet/session.js'

export interface PayCommandOptions {
  from?: string
  /** Most this request may cost, in dollars of a stablecoin. */
  max?: string
  method?: string
  header?: string[]
  data?: string
  yes?: boolean
  dryRun?: boolean
  /** Sign, print the payment header, and send nothing. */
  printHeader?: boolean
}

export type Offer = PaymentRequirements & { maxAmountRequired?: string }

export interface PricedOffer {
  offer: Offer
  amount: string
  chain: ChainInfo
  token: TokenInfo
}

/** The first option this wallet can pay within the limit, or the reasons there is none. */
export function chooseOffer(
  accepts: Offer[],
  wallet: Pick<SelectedWallet, 'evmAddress' | 'solanaAddress'>,
  max: string,
): PricedOffer {
  const refused: string[] = []
  for (const offer of accepts) {
    const amount = offer.maxAmountRequired ?? offer.amount
    const chain = findChain(String(offer.network))
    if (!chain) {
      refused.push(`${JSON.stringify(offer.network)}: unknown network`)
      continue
    }
    const token = chain.tokens.find((t) =>
      chain.kind === 'evm' ? t.address.toLowerCase() === String(offer.asset).toLowerCase() : t.address === offer.asset,
    )
    if (!token || !/^\d+$/.test(String(amount))) {
      refused.push(`${chain.key}: not priced in a stablecoin agenti knows`)
      continue
    }
    const price = `${fromAtomic(BigInt(amount), token.decimals)} ${token.symbol} on ${chain.key}`
    if (!(chain.kind === 'evm' ? wallet.evmAddress : wallet.solanaAddress)) {
      refused.push(`${price}: the wallet has no ${chain.kind} key`)
    } else if (BigInt(amount) > toAtomic(max, token.decimals)) {
      refused.push(`${price}: over the limit of $${max}`)
    } else {
      return { offer, amount, chain, token }
    }
  }
  throw new Error(`Cannot pay for this: ${refused.join('; ') || 'the server offered no payment options'}`)
}

function parseHeaders(lines: string[] | undefined): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const line of lines ?? []) {
    const colon = line.indexOf(':')
    if (colon < 1) throw new Error(`Invalid header "${line}". Use "Name: value".`)
    headers[line.slice(0, colon).trim()] = line.slice(colon + 1).trim()
  }
  return headers
}

async function readChallenge(response: Response): Promise<PaymentRequired> {
  const http = new x402HTTPClient(createAgentiX402Client({}))
  const body: unknown = await response.clone().json().catch(() => undefined)
  try {
    return http.getPaymentRequiredResponse((name) => response.headers.get(name), body)
  } catch {
    throw new Error('The server answered 402 without x402 payment terms')
  }
}

/** Returns the process exit code: 0 when the server answered with success, 1 otherwise. */
export async function runPay(
  session: Session,
  url: string,
  options: PayCommandOptions = {},
  log: (line: string) => void = (line) => console.error(line),
): Promise<number> {
  const target = new URL(url)
  if (target.protocol !== 'http:' && target.protocol !== 'https:') throw new Error('Only http and https URLs can be paid')
  const max = options.max ?? '1'
  if (toAtomic(max, 6) === 0n) throw new Error('--max must be more than 0')

  const init: RequestInit = {
    method: (options.method ?? (options.data === undefined ? 'GET' : 'POST')).toUpperCase(),
    headers: parseHeaders(options.header),
    ...(options.data === undefined ? {} : { body: options.data }),
  }

  const first = await fetch(target, init)
  if (first.status !== 402) {
    log(`${first.status}: no payment needed`)
    session.terminal.out(await first.text())
    return first.ok ? 0 : 1
  }
  const required = await readChallenge(first)
  const wallet = selectWallet(session, options.from)
  const { offer, amount, chain, token } = chooseOffer(required.accepts as Offer[], wallet, max)
  const price = `${fromAtomic(BigInt(amount), token.decimals)} ${token.symbol} on ${chain.key}`
  log(`${target.origin} asks for ${price}, paid to ${JSON.stringify(offer.payTo)}`)
  if (options.dryRun) {
    log('Dry run: nothing was signed or sent.')
    return 0
  }
  if (!(await confirm(session, options.yes, `Pay ${price} from ${wallet.name}?`))) {
    log('Cancelled. Nothing was paid.')
    return 1
  }

  const keys = await wallet.unlock()
  // What was confirmed is this option at this price, so nothing else may be signed.
  const spendControls = {
    maxAmountPerPayment: `$${max}`,
    allowedAssets: [{ network: offer.network, asset: offer.asset, maxAmountPerPayment: amount }],
  }

  if (options.printHeader) {
    const http = new x402HTTPClient(createAgentiX402Client({ ...keys, maxAmount: amount, spendControls }))
    const payload = await http.createPaymentPayload({ ...required, accepts: [offer] })
    const header = Object.entries(http.encodePaymentSignatureHeader(payload))[0]
    if (!header) throw new Error('The payment could not be encoded')
    log(`Signed, not sent. Whoever has this header can use it to pay ${price} once, until it expires.`)
    session.terminal.out(`${header[0]}: ${header[1]}`)
    return 0
  }

  // pay() takes both halves. The one this wallet lacks is never reached: the option above is on the
  // other chain, and a key that cannot sign fails before anything is sent.
  const noEvm = { address: '0x0000000000000000000000000000000000000000', privateKey: '0x' } as const
  const noSolana = { address: '', privateKey: new Uint8Array() }
  const paid = await pay(target.href, keys.evm ?? noEvm, keys.solana ?? noSolana, {
    ...init,
    maxAmount: amount,
    preferNetworks: [String(offer.network)],
    spendControls,
  })
  try {
    const http = new x402HTTPClient(createAgentiX402Client({}))
    const receipt = http.getPaymentSettleResponse((name) => paid.headers.get(name))
    log(`${paid.status}: paid ${price}, transaction ${JSON.stringify(receipt.transaction)}`)
  } catch {
    log(
      paid.ok
        ? `${paid.status}: the server accepted a payment of ${price} but sent no receipt`
        : `${paid.status}: the server did not confirm the payment. Check your balance before you try again.`,
    )
  }
  session.terminal.out(await paid.text())
  return paid.ok ? 0 : 1
}
