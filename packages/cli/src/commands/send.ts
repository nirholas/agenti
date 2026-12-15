import { send, resolveRecipient, parsePayTarget, TransferUnconfirmedError } from '@agenti/sdk'
import { findToken, getChainInfo, toAtomic } from '@agenti/core'
import type { AgentiWallet, EVMWallet, SolanaWallet } from '@agenti/core'
import { confirm, selectWallet } from '../wallet/session.js'
import type { Session } from '../wallet/session.js'

export interface SendCommandOptions {
  from?: string
  chain?: string
  yes?: boolean
  dryRun?: boolean
}

export interface SendRequest {
  amount: string
  token: string
  recipient: string
}

/** Reads `5 USDC to 0x...`. The word "to" is optional. */
export function parseSendWords(words: string[]): SendRequest {
  const [amount, token, third, fourth, ...rest] = words
  const recipient = third?.toLowerCase() === 'to' ? fourth : third
  const extra = third?.toLowerCase() === 'to' ? rest.length > 0 : fourth !== undefined
  if (!amount || !token || !recipient || extra) {
    throw new Error('Use: agenti send <amount> <token> to <address or name>, for example: agenti send 5 USDC to agent.eth')
  }
  if (!/^\d+(\.\d+)?$/.test(amount)) throw new Error(`Invalid amount "${amount}". Use a plain number such as 5 or 0.25.`)
  return { amount, token, recipient }
}

/** The SDK takes a wallet with both halves. The missing one cannot sign, so using it fails before sending. */
export function sdkWallet(keys: { evm?: EVMWallet; solana?: SolanaWallet }): AgentiWallet {
  return {
    evm: keys.evm ?? { address: '0x0000000000000000000000000000000000000000', privateKey: '0x' },
    solana: keys.solana ?? { address: '', privateKey: new Uint8Array() },
  }
}

/** Returns the exit code: 0 sent, 1 not sent, 2 sent but not confirmed. */
export async function runSend(
  session: Session,
  words: string[],
  options: SendCommandOptions = {},
  log: (line: string) => void = (line) => console.error(line),
): Promise<number> {
  const { amount, token, recipient } = parseSendWords(words)
  const wallet = selectWallet(session, options.from)

  const target = parsePayTarget(recipient)
  if (target.kind === 'url') throw new Error(`${recipient} is a web address. To pay for a request, use: agenti pay ${recipient}`)
  const onSolana = target.kind === 'sns' || (target.kind === 'address' && target.chainKind === 'solana')
  const chain = getChainInfo(options.chain ?? (onSolana ? 'solana' : 'base'))
  const sender = chain.kind === 'evm' ? wallet.evmAddress : wallet.solanaAddress
  if (!sender) throw new Error(`${wallet.name} has no ${chain.kind === 'evm' ? 'EVM' : 'Solana'} key, so it cannot send on ${chain.key}`)

  const known = findToken(chain, token)
  if (!known && !/^(0x[0-9a-f]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/i.test(token)) {
    const symbols = [chain.native, ...chain.tokens].map((t) => t.symbol).join(', ')
    throw new Error(`${token} is not a known token on ${chain.key}. Known: ${symbols}. Pass a contract address for others.`)
  }
  if (known && toAtomic(amount, known.decimals) === 0n) throw new Error('The amount must be more than zero')

  // The name is resolved once and the address shown here is the one that is paid.
  const { address, name } = await resolveRecipient(recipient, { chain: chain.key })
  if (address === sender) throw new Error('That is the wallet you are sending from')

  log(`Send    ${amount} ${known ? known.symbol : `of token ${token}`}`)
  log(`From    ${wallet.name} (${sender})`)
  log(`To      ${name ? `${name} (${address})` : address}`)
  log(`Network ${chain.name}${chain.testnet ? ' (testnet)' : ''}`)
  if (options.dryRun) {
    log('Dry run: nothing was signed or sent.')
    return 0
  }
  if (!(await confirm(session, options.yes, 'Send it? This cannot be undone.'))) {
    log('Cancelled. Nothing was sent.')
    return 1
  }

  try {
    const result = await send(sdkWallet(await wallet.unlock()), { to: address, amount, token, chain: chain.key })
    log(`Sent ${result.amount} ${result.token}`)
    session.terminal.out(result.explorerUrl ?? result.hash)
    return 0
  } catch (err) {
    if (!(err instanceof TransferUnconfirmedError)) throw err
    log(err.message)
    if (err.hash) session.terminal.out(err.hash)
    return 2
  }
}
