import type { EVMWallet, SolanaWallet } from '@agenti/core'
import { Keystore } from './keystore.js'
import type { WalletEntry } from './keystore.js'
import { parseEvmKey, parseSolanaKey } from './keys.js'
import type { Terminal } from './prompt.js'

export interface Session {
  terminal: Terminal
  env: NodeJS.ProcessEnv
  keystore: Keystore
}

export interface SelectedWallet extends WalletEntry {
  /** Decrypts the keys. Called only once something is about to be signed. */
  unlock(): Promise<{ evm?: EVMWallet; solana?: SolanaWallet }>
}

export async function readPassphrase(session: Session, question: string): Promise<string> {
  const fromEnv = session.env['AGENTI_PASSPHRASE']
  if (fromEnv) return fromEnv
  if (!session.terminal.interactive) {
    throw new Error('Set AGENTI_PASSPHRASE to unlock the wallet when there is no terminal to ask in')
  }
  return session.terminal.askHidden(question)
}

/**
 * Picks the wallet a command acts for: `--from`, then the environment keys the
 * MCP server also uses, then the only stored wallet. Several stored wallets and
 * no `--from` is an error, because guessing would spend the wrong agent's money.
 */
export function selectWallet(session: Session, from?: string): SelectedWallet {
  const { env, keystore } = session
  if (!from) {
    const evmKey = env['AGENTI_EVM_PRIVATE_KEY']
    const solanaKey = env['AGENTI_SOLANA_PRIVATE_KEY']
    if (evmKey || solanaKey) {
      const evm = evmKey ? parseEvmKey(evmKey) : undefined
      const solana = solanaKey ? parseSolanaKey(solanaKey) : undefined
      return {
        name: 'environment keys',
        ...(evm ? { evmAddress: evm.address } : {}),
        ...(solana ? { solanaAddress: solana.address } : {}),
        unlock: async () => ({ ...(evm ? { evm } : {}), ...(solana ? { solana } : {}) }),
      }
    }
    const wallets = keystore.list()
    if (wallets.length === 0) throw new Error('No wallet found. Create one with: agenti wallet add my-agent')
    if (wallets.length > 1) throw new Error(`Choose a wallet with --from: ${wallets.map((w) => w.name).join(', ')}`)
    from = wallets[0]!.name
  }
  const entry = keystore.get(from)
  return {
    ...entry,
    unlock: async () => {
      const keys = await keystore.unlock(entry.name, await readPassphrase(session, `Passphrase for ${entry.name}: `))
      return {
        ...(keys.evmPrivateKey ? { evm: parseEvmKey(keys.evmPrivateKey) } : {}),
        ...(keys.solanaSecretKey ? { solana: parseSolanaKey(Buffer.from(keys.solanaSecretKey).toString('hex')) } : {}),
      }
    },
  }
}

/** Asks before money moves. Without a terminal, only --yes can approve. */
export async function confirm(session: Session, yes: boolean | undefined, question: string): Promise<boolean> {
  if (yes) return true
  if (!session.terminal.interactive) throw new Error('Nothing was sent: there is no terminal to confirm in. Pass --yes to approve.')
  const answer = await session.terminal.ask(`${question} [y/N] `)
  return /^y(es)?$/i.test(answer.trim())
}
