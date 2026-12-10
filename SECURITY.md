# Security Policy

## Reporting a vulnerability

Please do not open a public issue for a vulnerability.

Use GitHub's private reporting: https://github.com/nirholas/agenti/security/advisories/new

You will get an acknowledgement within 3 business days and a status update within 10. Fixes ship in the next release with credit to the reporter unless you prefer otherwise.

## Scope

In scope: this repository's code and its documented configuration. Out of scope: third-party services it talks to, and findings that need a compromised machine or a leaked key.

## Supported versions

The latest release (or the default branch when there are no releases) receives fixes.

<!-- pq-crypto:start -->
## Cryptography and post-quantum readiness

Reviewed 2026-12-10 against NIST FIPS 203 (ML-KEM), FIPS 204 (ML-DSA) and FIPS 205 (SLH-DSA), NIST IR 8547 and NSA CNSA 2.0.

| Area | What this repository uses | Quantum status |
|---|---|---|
| Transport (Node.js) | TLS comes from the OpenSSL bundled with Node. `engines.node` is `^22.20.0 \|\| >=24.5.0`. | Node 22.20+ and 24.5+ bundle OpenSSL 3.5, which offers the hybrid X25519MLKEM768 key exchange (X25519 plus ML-KEM-768, FIPS 203) by default. Node 18 and 20 are end of life and bundle OpenSSL 3.0, which cannot negotiate it. |
| Transport (Python) | `packages/sdk-python` requires Python 3.11 or later and uses the `ssl` module of whatever OpenSSL the interpreter was built against. The repository ships no Dockerfile. | X25519MLKEM768 needs OpenSSL 3.5 or later: Debian trixie (the current `python:*-slim` base) or Alpine 3.22+. Bookworm-based images ship OpenSSL 3.0 and cannot negotiate it. |
| Randomness for secrets | Order salts (`generateOrderSalt` in `packages/sdk/src/polymarket.ts`), payment-gate nonces, wallet sign-in challenge nonces (`demo/src/kit/nonce.ts`), API keys and session ids all come from `crypto.randomBytes`, `crypto.getRandomValues` or Python `secrets`. The remaining `Math.random()` calls are retry jitter, chart animation and synthetic data in the examples. | 128 or more bits from the operating system CSPRNG. viem's `generateSiweNonce` is not used because it draws from `Math.random`. |
| Session cookies and API keys | The demo signs its session cookie with HMAC-SHA-256 and refuses a `SESSION_SECRET` shorter than 32 characters. API keys are 192 random bits, stored only as a SHA-256 hash. | Symmetric and hash-based, so no quantum key-recovery exposure. Keep the secret at 256 bits. |
| Payment authorizations | The facilitator verifies EIP-3009 `TransferWithAuthorization` signatures (EIP-712, secp256k1 ECDSA) signed by the payer's own wallet, and tracks nonces to stop replay. The Python SDK and the demo agent create each nonce from 32 random bytes; the TypeScript SDK signs through the x402 client library. | The signing key belongs to the payer and the verifying contract is the token's, so this repository cannot add an ML-DSA co-signature. Quantum-vulnerable until the EVM account model changes. |
| Wallet sign-in | The demo verifies SIWE (EVM, including ERC-1271 and ERC-6492 smart accounts) and Solana Ed25519 sign-in messages from the user's wallet. Each challenge is single use and expires in ten minutes. | Third-party wallet signatures are verified, not issued here, so there is no application signature to co-sign. They follow the Ethereum and Solana key changes. |
| Exchange and venue requests | Binance and Polymarket API requests are authenticated with HMAC-SHA-256 as those services require. Hyperliquid actions use its mandated EIP-712 signature with a millisecond-timestamp nonce. | HMAC-SHA-256 keeps its margin against quantum search. The venue-mandated signature schemes follow the venue. |
| Solana keys | Solana accounts and transactions are signed with Ed25519. Keypairs are generated with `Keypair.generate()` or derived from a BIP-39 mnemonic. | Quantum-vulnerable. NIST IR 8547 deprecates EdDSA after 2030 and disallows it after 2035. Account keys can only move to a post-quantum scheme through a Solana protocol change; this repository will follow one when it ships. |
| EVM keys | EVM accounts and transactions are signed with secp256k1 ECDSA. Keys come from viem `generatePrivateKey`, a BIP-39 mnemonic or Python `secrets.token_hex(32)`. Private keys are read from the environment, are never written to disk by the SDKs and are not committed. The keys in test files are the public Hardhat and Anvil development keys. | Quantum-vulnerable, on the same IR 8547 dates as ECDSA. Only an Ethereum protocol change (for example account abstraction with a post-quantum verifier) can move account keys. |

Dates that apply: NIST IR 8547 (final, October 2026) deprecates quantum-vulnerable signatures and key establishment (RSA, ECDSA, EdDSA, ECDH) after 2030 and disallows them after 2035, and disallows 112-bit symmetric ciphers in 2030. CNSA 2.0 requires quantum-resistant algorithms in new US National Security System acquisitions from 2027-01-01. AES-256 and SHA-256 or stronger keep their security margin against quantum search.

Report a weakness in this section the same way as any other vulnerability. To re-run the scan: `node scripts/pq-scan.mjs <path-to-this-repo>` from [nirholas/three.ws](https://github.com/nirholas/three.ws).
<!-- pq-crypto:end -->
