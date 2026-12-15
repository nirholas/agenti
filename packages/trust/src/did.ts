/**
 * DIDs for agent wallets and agent domains.
 *
 * - did:pkh  https://github.com/w3c-ccg/did-pkh/blob/main/did-pkh-method-draft.md
 * - did:web  https://w3c-ccg.github.io/did-method-web/
 */

import { Resolver, type DIDDocument, type DIDResolutionResult, type DIDResolver } from 'did-resolver'
import { safeFetchJson, type SafeFetchOptions } from './safe-fetch.js'
import { parseAccountId, toAccountId } from './wallet.js'

/** `did:pkh` for a wallet, e.g. `walletDid('0x...', 'eip155:8453')`. */
export function walletDid(address: string, network: string): string {
  return `did:pkh:${toAccountId(address, network)}`
}

/** The wallet behind a `did:pkh`, or null for any other DID. */
export function walletFromDid(did: string): ReturnType<typeof parseAccountId> {
  return did.startsWith('did:pkh:') ? parseAccountId(did.slice('did:pkh:'.length)) : null
}

/** DID document for a `did:pkh`. It is derived from the DID itself, so no network call is needed. */
export function walletDidDocument(did: string): DIDDocument {
  const wallet = walletFromDid(did)
  if (!wallet) throw new Error(`Not a supported did:pkh: ${did.slice(0, 200)}`)
  const accountId = `${wallet.network}:${wallet.address}`
  const id = `did:pkh:${accountId}`
  const method = `${id}#blockchainAccountId`
  const evm = wallet.rail === 'evm'
  return {
    '@context': [
      'https://www.w3.org/ns/did/v1',
      evm
        ? { blockchainAccountId: 'https://w3id.org/security#blockchainAccountId', EcdsaSecp256k1RecoveryMethod2020: 'https://identity.foundation/EcdsaSecp256k1RecoverySignature2020#EcdsaSecp256k1RecoveryMethod2020' }
        : { blockchainAccountId: 'https://w3id.org/security#blockchainAccountId', publicKeyBase58: 'https://w3id.org/security#publicKeyBase58', Ed25519VerificationKey2018: 'https://w3id.org/security#Ed25519VerificationKey2018' },
    ],
    id,
    verificationMethod: [
      {
        id: method,
        type: evm ? 'EcdsaSecp256k1RecoveryMethod2020' : 'Ed25519VerificationKey2018',
        controller: id,
        blockchainAccountId: accountId,
        ...(evm ? {} : { publicKeyBase58: wallet.address }),
      },
    ],
    authentication: [method],
    assertionMethod: [method],
  }
}

/** Where a `did:web` document lives. `did:web:agent.example:bots:a` is https://agent.example/bots/a/did.json */
export function webDidUrl(did: string): string {
  const match = /^did:web:([A-Za-z0-9.-]+(?:%3A\d{1,5})?)((?::[A-Za-z0-9._~%-]+)*)$/i.exec(did)
  if (!match) throw new Error(`Not a valid did:web: ${did.slice(0, 200)}`)
  const path = (match[2] as string).split(':').filter(Boolean)
  if (path.some((part) => /^\.{1,2}$/.test(decodeURIComponent(part)) || /[/\\]/.test(decodeURIComponent(part)))) {
    throw new Error(`Not a valid did:web path: ${did.slice(0, 200)}`)
  }
  return `https://${decodeURIComponent(match[1] as string)}/${path.length ? path.join('/') : '.well-known'}/did.json`
}

/** `did:web` for a site, e.g. `webDid('https://agent.example')`. */
export function webDid(origin: string): string {
  const url = new URL(origin)
  const path = url.pathname.split('/').filter(Boolean)
  return ['did:web', url.host.replace(':', '%3A'), ...path].join(':')
}

/** A `did:web` document that names the agent's wallets. Serve it at {@link webDidUrl}. */
export function buildWebDidDocument(params: { did: string; accounts: string[]; services?: DIDDocument['service'] }): DIDDocument {
  webDidUrl(params.did)
  if (params.accounts.length === 0) throw new Error('A DID document needs at least one wallet')
  const methods = params.accounts.map((account, i) => {
    const [method] = walletDidDocument(`did:pkh:${account}`).verificationMethod ?? []
    return { ...(method as NonNullable<typeof method>), id: `${params.did}#wallet-${i}`, controller: params.did }
  })
  return {
    '@context': ['https://www.w3.org/ns/did/v1'],
    id: params.did,
    alsoKnownAs: params.accounts.map((account) => `did:pkh:${account}`),
    verificationMethod: methods,
    authentication: methods.map((m) => m.id),
    assertionMethod: methods.map((m) => m.id),
    ...(params.services ? { service: params.services } : {}),
  }
}

const found = (didDocument: DIDDocument): DIDResolutionResult => ({
  didResolutionMetadata: { contentType: 'application/did+ld+json' },
  didDocument,
  didDocumentMetadata: {},
})
const failed = (error: string, message: string): DIDResolutionResult => ({
  didResolutionMetadata: { error, message },
  didDocument: null,
  didDocumentMetadata: {},
})

/** A did-resolver `Resolver` for `did:pkh` and `did:web`. */
export function createDidResolver(options: SafeFetchOptions & { fetchJson?: typeof safeFetchJson } = {}): Resolver {
  const { fetchJson = safeFetchJson, ...fetchOptions } = options
  const pkh: DIDResolver = async (did) => {
    try {
      return found(walletDidDocument(did))
    } catch (err) {
      return failed('invalidDid', (err as Error).message)
    }
  }
  const web: DIDResolver = async (did) => {
    let url: string
    try {
      url = webDidUrl(did)
    } catch (err) {
      return failed('invalidDid', (err as Error).message)
    }
    try {
      // No redirects: the DID names the host, and only that host may answer for it.
      const { json } = await fetchJson(url, { ...fetchOptions, maxRedirects: 0 })
      const document = json as DIDDocument
      if (!document || typeof document !== 'object' || document.id !== did) return failed('notFound', `${url} does not describe ${did}`)
      return found(document)
    } catch (err) {
      return failed('notFound', (err as Error).message)
    }
  }
  return new Resolver({ pkh, web })
}
