import { getAllBalances, resolveRecipient, parsePayTarget } from '@agenti/sdk'
import { getChainInfo } from '@agenti/core'
import { selectWallet } from '../wallet/session.js'
import type { Session } from '../wallet/session.js'

export interface BalanceCommandOptions {
  from?: string
  /** Comma-separated chain names. Default: every mainnet. */
  chain?: string
  json?: boolean
}

/** Returns the exit code: 0 when every chain answered, 1 when some balances are unknown. */
export async function runBalance(
  session: Session,
  address: string | undefined,
  options: BalanceCommandOptions = {},
  log: (line: string) => void = (line) => console.error(line),
): Promise<number> {
  let owner: { evmAddress?: string; solanaAddress?: string }
  if (address) {
    const resolved = await resolveRecipient(address)
    const target = parsePayTarget(resolved.address)
    owner = target.kind === 'address' && target.chainKind === 'solana' ? { solanaAddress: resolved.address } : { evmAddress: resolved.address }
  } else {
    const { evmAddress, solanaAddress } = selectWallet(session, options.from)
    owner = { ...(evmAddress ? { evmAddress } : {}), ...(solanaAddress ? { solanaAddress } : {}) }
  }

  const chains = options.chain?.split(',').map((name) => getChainInfo(name.trim()).key)
  const report = await getAllBalances({ ...owner, ...(chains ? { chains } : {}) })
  if (options.json) {
    session.terminal.out(JSON.stringify(report, (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value), 2))
    return report.errors.length ? 1 : 0
  }
  for (const { amount, token, chain } of report.balances) session.terminal.out(`${amount} ${token}  ${chain}`)
  if (report.balances.length === 0 && report.errors.length === 0) session.terminal.out('No balance found')
  if (report.errors.length) {
    log(`Could not read ${report.errors.map((e) => e.chain).join(', ')}. Those balances are unknown, not zero.`)
    return 1
  }
  return 0
}
