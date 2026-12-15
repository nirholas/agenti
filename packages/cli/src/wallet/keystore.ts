import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync, linkSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

/**
 * Wallets on disk: one JSON file per wallet, private keys sealed with
 * AES-256-GCM under a key derived from the passphrase with scrypt. Addresses
 * stay readable so `wallet list` needs no passphrase, and they are bound into
 * the authentication tag, so editing an address makes the file refuse to open.
 */

const SCRYPT = { N: 2 ** 17, r: 8, p: 1 } as const

const hex = z.string().regex(/^[0-9a-f]+$/)

const walletFileSchema = z.object({
  version: z.literal(1),
  name: z.string(),
  evmAddress: z.string().optional(),
  solanaAddress: z.string().optional(),
  kdf: z.object({ name: z.literal('scrypt'), N: z.literal(SCRYPT.N), r: z.literal(SCRYPT.r), p: z.literal(SCRYPT.p), salt: hex }),
  cipher: z.object({ name: z.literal('aes-256-gcm'), iv: hex, tag: hex, data: hex }),
})

type WalletFile = z.infer<typeof walletFileSchema>

export interface WalletKeys {
  evmPrivateKey?: `0x${string}`
  solanaSecretKey?: Uint8Array
}

export interface WalletEntry {
  name: string
  evmAddress?: string
  solanaAddress?: string
}

const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/i

export function assertWalletName(name: string): void {
  if (!NAME.test(name)) throw new Error(`Invalid wallet name "${name}". Use letters, digits, - and _ (64 at most).`)
}

/** Where wallets live: AGENTI_HOME, or ~/.agenti. */
export function keystoreDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env['AGENTI_HOME'] || join(homedir(), '.agenti'), 'wallets')
}

function deriveKey(passphrase: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(passphrase.normalize('NFKC'), salt, 32, { ...SCRYPT, maxmem: 256 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    )
  })
}

function boundFields(file: Pick<WalletFile, 'name' | 'evmAddress' | 'solanaAddress'>): Buffer {
  return Buffer.from(JSON.stringify(['agenti-wallet-v1', file.name, file.evmAddress ?? null, file.solanaAddress ?? null]))
}

function toEntry(file: WalletFile): WalletEntry {
  return {
    name: file.name,
    ...(file.evmAddress ? { evmAddress: file.evmAddress } : {}),
    ...(file.solanaAddress ? { solanaAddress: file.solanaAddress } : {}),
  }
}

export class Keystore {
  constructor(readonly dir: string = keystoreDir()) {}

  private path(name: string): string {
    assertWalletName(name)
    return join(this.dir, `${name.toLowerCase()}.json`)
  }

  private read(name: string): WalletFile {
    const path = this.path(name)
    if (!existsSync(path)) {
      const known = this.list().map((w) => w.name)
      throw new Error(
        `No wallet named "${name}".` + (known.length ? ` Known wallets: ${known.join(', ')}` : ` Create one with: agenti wallet add ${name}`),
      )
    }
    const parsed = walletFileSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')))
    if (!parsed.success) throw new Error(`${path} is not a wallet file this version can read`)
    return parsed.data
  }

  has(name: string): boolean {
    return existsSync(this.path(name))
  }

  list(): WalletEntry[] {
    if (!existsSync(this.dir)) return []
    return readdirSync(this.dir)
      .filter((file) => file.endsWith('.json'))
      .sort()
      .map((file) => toEntry(this.read(file.slice(0, -'.json'.length))))
  }

  get(name: string): WalletEntry {
    return toEntry(this.read(name))
  }

  /** Encrypts and stores a wallet. Refuses to replace one that exists. */
  async add(entry: WalletEntry, keys: WalletKeys, passphrase: string): Promise<void> {
    const path = this.path(entry.name)
    if (passphrase.length < 8) throw new Error('Use a passphrase of at least 8 characters')
    const salt = randomBytes(32)
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', await deriveKey(passphrase, salt), iv)
    cipher.setAAD(boundFields(entry))
    const secret = JSON.stringify({
      evm: keys.evmPrivateKey,
      solana: keys.solanaSecretKey ? Buffer.from(keys.solanaSecretKey).toString('hex') : undefined,
    })
    const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
    const file: WalletFile = {
      version: 1,
      ...entry,
      kdf: { name: 'scrypt', ...SCRYPT, salt: salt.toString('hex') },
      cipher: { name: 'aes-256-gcm', iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex'), data: data.toString('hex') },
    }
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    chmodSync(this.dir, 0o700)
    const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`
    writeFileSync(temporary, JSON.stringify(file, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
    try {
      // link() fails when the target exists, so two processes cannot overwrite each other's keys.
      linkSync(temporary, path)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`A wallet named "${entry.name}" already exists`)
      if (existsSync(path)) throw err
      // Some filesystems have no hard links. The check above still covers the ordinary case.
      renameSync(temporary, path)
    } finally {
      rmSync(temporary, { force: true })
    }
  }

  async unlock(name: string, passphrase: string): Promise<WalletKeys> {
    const file = this.read(name)
    const decipher = createDecipheriv(
      'aes-256-gcm',
      await deriveKey(passphrase, Buffer.from(file.kdf.salt, 'hex')),
      Buffer.from(file.cipher.iv, 'hex'),
      { authTagLength: 16 },
    )
    decipher.setAAD(boundFields(file))
    decipher.setAuthTag(Buffer.from(file.cipher.tag, 'hex'))
    let secret: { evm?: `0x${string}`; solana?: string }
    try {
      secret = JSON.parse(Buffer.concat([decipher.update(Buffer.from(file.cipher.data, 'hex')), decipher.final()]).toString('utf8'))
    } catch {
      throw new Error(`Wrong passphrase for "${name}", or the wallet file was changed`)
    }
    return {
      ...(secret.evm ? { evmPrivateKey: secret.evm } : {}),
      ...(secret.solana ? { solanaSecretKey: new Uint8Array(Buffer.from(secret.solana, 'hex')) } : {}),
    }
  }
}
