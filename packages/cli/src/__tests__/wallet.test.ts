import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import bs58 from 'bs58'
import { generateEVMWallet, generateSolanaWallet } from '@agenti/core'
import { Keystore } from '../wallet/keystore.js'
import { parseEvmKey, parseSolanaKey } from '../wallet/keys.js'
import { confirm, selectWallet } from '../wallet/session.js'
import type { Session } from '../wallet/session.js'
import { runWalletAdd, runWalletList } from '../commands/wallet.js'

const PASSPHRASE = 'correct horse battery'

// Unlocking is slow on purpose (scrypt), and slower still on a busy CI machine.
vi.setConfig({ testTimeout: 60_000 })

describe('agent wallets', () => {
  let dir: string
  let output: string[]
  let session: Session

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agenti-cli-'))
    output = []
    session = {
      env: { AGENTI_PASSPHRASE: PASSPHRASE },
      keystore: new Keystore(path.join(dir, 'wallets')),
      terminal: {
        interactive: false,
        out: (line) => output.push(line),
        ask: () => Promise.reject(new Error('asked without a terminal')),
        askHidden: () => Promise.reject(new Error('asked without a terminal')),
      },
    }
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  const file = (name: string) => path.join(dir, 'wallets', `${name}.json`)

  it('creates a wallet that unlocks to the addresses it shows, and never prints or stores a key in the clear', async () => {
    await runWalletAdd(session, 'my-agent')
    const wallet = selectWallet(session, 'my-agent')
    const keys = await wallet.unlock()
    expect(keys.evm?.address).toBe(wallet.evmAddress)
    expect(keys.solana?.address).toBe(wallet.solanaAddress)

    runWalletList(session)
    const visible = output.join('\n') + fs.readFileSync(file('my-agent'), 'utf8')
    expect(visible).toContain(wallet.evmAddress)
    const solanaKey = Buffer.from(keys.solana!.privateKey)
    for (const secret of [keys.evm!.privateKey.slice(2), solanaKey.toString('hex'), bs58.encode(solanaKey), PASSPHRASE]) {
      expect(visible).not.toContain(secret)
    }
    expect(fs.statSync(file('my-agent')).mode & 0o777).toBe(0o600)
    expect(fs.statSync(path.dirname(file('my-agent'))).mode & 0o777).toBe(0o700)
    expect(fs.readdirSync(path.join(dir, 'wallets'))).toEqual(['my-agent.json'])
  })

  it('imports existing keys from the environment', async () => {
    const [evm, solana] = [generateEVMWallet(), generateSolanaWallet()]
    session.env['AGENTI_EVM_PRIVATE_KEY'] = evm.privateKey
    session.env['AGENTI_SOLANA_PRIVATE_KEY'] = bs58.encode(solana.privateKey)
    await runWalletAdd(session, 'imported', { import: true })
    expect(session.keystore.get('imported')).toEqual({ name: 'imported', evmAddress: evm.address, solanaAddress: solana.address })
  })

  it('refuses a wrong passphrase, an edited address and a second wallet with the same name', async () => {
    await runWalletAdd(session, 'agent')
    await expect(session.keystore.unlock('agent', 'not the passphrase')).rejects.toThrow('Wrong passphrase')
    await expect(runWalletAdd(session, 'AGENT')).rejects.toThrow('already exists')

    const stored = JSON.parse(fs.readFileSync(file('agent'), 'utf8')) as { evmAddress: string }
    fs.writeFileSync(file('agent'), JSON.stringify({ ...stored, evmAddress: generateEVMWallet().address }))
    await expect(session.keystore.unlock('agent', PASSPHRASE)).rejects.toThrow('was changed')
  })

  it('does not let two processes create the same wallet', async () => {
    const add = () => session.keystore.add({ name: 'race' }, { evmPrivateKey: generateEVMWallet().privateKey }, PASSPHRASE)
    const results = await Promise.allSettled([add(), add(), add()])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  })

  it.each(['../evil', 'a/b', '', '.hidden', 'a'.repeat(65)])('rejects the wallet name %j', async (name) => {
    await expect(runWalletAdd(session, name)).rejects.toThrow('Invalid wallet name')
  })

  it('never guesses between wallets', async () => {
    expect(() => selectWallet(session)).toThrow('No wallet found')
    await runWalletAdd(session, 'one')
    expect(selectWallet(session).name).toBe('one')
    await runWalletAdd(session, 'two')
    expect(() => selectWallet(session)).toThrow('Choose a wallet with --from: one, two')
    expect(() => selectWallet(session, 'three')).toThrow('Known wallets: one, two')
    session.env['AGENTI_EVM_PRIVATE_KEY'] = generateEVMWallet().privateKey
    expect(selectWallet(session).name).toBe('environment keys')
    expect(selectWallet(session, 'two').name).toBe('two')
  })

  it('needs an explicit yes', async () => {
    await expect(confirm(session, false, 'Send?')).rejects.toThrow('--yes')
    expect(await confirm(session, true, 'Send?')).toBe(true)
    for (const [answer, expected] of [['y', true], ['YES', true], ['', false], ['n', false], ['yess', false]] as const) {
      const asked = { ...session, terminal: { ...session.terminal, interactive: true, ask: () => Promise.resolve(answer) } }
      expect(await confirm(asked, undefined, 'Send?')).toBe(expected)
    }
  })

  it('reads every key format and never repeats a bad key', () => {
    const { address, privateKey } = generateSolanaWallet()
    const hex = Buffer.from(privateKey).toString('hex')
    for (const form of [bs58.encode(privateKey), hex, `0x${hex}`, hex.slice(0, 64), JSON.stringify([...privateKey])]) {
      expect(parseSolanaKey(form).address).toBe(address)
    }
    const mismatched = hex.slice(0, 64) + '00'.repeat(32)
    for (const [parse, bad] of [[parseSolanaKey, 'secret-ish'], [parseSolanaKey, mismatched], [parseEvmKey, '0x1234'], [parseEvmKey, '0'.repeat(64)]] as const) {
      expect(() => parse(bad)).toThrow(/^Not a valid/)
      expect(() => parse(bad)).not.toThrow(bad)
    }
  })
})
