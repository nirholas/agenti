import { generateEVMWallet, generateSolanaWallet } from '@agenti/core'
import type { EVMWallet, SolanaWallet } from '@agenti/core'
import { assertWalletName } from '../wallet/keystore.js'
import { parseEvmKey, parseSolanaKey } from '../wallet/keys.js'
import { readPassphrase } from '../wallet/session.js'
import type { Session } from '../wallet/session.js'

export interface WalletAddOptions {
  /** Store existing keys instead of generating new ones. */
  import?: boolean
}

export async function runWalletAdd(session: Session, name: string, options: WalletAddOptions = {}): Promise<void> {
  const { terminal, env, keystore } = session
  assertWalletName(name)
  if (keystore.has(name)) throw new Error(`A wallet named "${name}" already exists`)

  let evm: EVMWallet | undefined
  let solana: SolanaWallet | undefined
  if (options.import) {
    const evmKey = env['AGENTI_EVM_PRIVATE_KEY'] ?? (terminal.interactive ? await terminal.askHidden('EVM private key (Enter to skip): ') : '')
    const solanaKey = env['AGENTI_SOLANA_PRIVATE_KEY'] ?? (terminal.interactive ? await terminal.askHidden('Solana private key (Enter to skip): ') : '')
    if (evmKey.trim()) evm = parseEvmKey(evmKey)
    if (solanaKey.trim()) solana = parseSolanaKey(solanaKey)
    if (!evm && !solana) {
      throw new Error('No key to import. Set AGENTI_EVM_PRIVATE_KEY or AGENTI_SOLANA_PRIVATE_KEY, or run this in a terminal.')
    }
  } else {
    evm = generateEVMWallet()
    solana = generateSolanaWallet()
  }

  const passphrase = await readPassphrase(session, 'New passphrase (at least 8 characters): ')
  if (!env['AGENTI_PASSPHRASE'] && (await terminal.askHidden('Repeat the passphrase: ')) !== passphrase) {
    throw new Error('The passphrases do not match. Nothing was saved.')
  }
  await keystore.add(
    { name, ...(evm ? { evmAddress: evm.address } : {}), ...(solana ? { solanaAddress: solana.address } : {}) },
    { ...(evm ? { evmPrivateKey: evm.privateKey } : {}), ...(solana ? { solanaSecretKey: solana.privateKey } : {}) },
    passphrase,
  )
  terminal.out(`Saved ${name} in ${keystore.dir}`)
  if (evm) terminal.out(`  EVM     ${evm.address}`)
  if (solana) terminal.out(`  Solana  ${solana.address}`)
  terminal.out('Back up that file and your passphrase. Without both, the funds cannot be recovered.')
}

export function runWalletList(session: Session): void {
  const wallets = session.keystore.list()
  if (wallets.length === 0) {
    session.terminal.out('No wallets yet. Create one with: agenti wallet add my-agent')
    return
  }
  for (const wallet of wallets) {
    session.terminal.out(wallet.name)
    if (wallet.evmAddress) session.terminal.out(`  EVM     ${wallet.evmAddress}`)
    if (wallet.solanaAddress) session.terminal.out(`  Solana  ${wallet.solanaAddress}`)
  }
}
