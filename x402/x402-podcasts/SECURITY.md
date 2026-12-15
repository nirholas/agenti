# Security Policy

## Reporting a vulnerability

Please do not open a public issue for a vulnerability.

Use GitHub's private reporting: https://github.com/nirholas/x402-podcasts/security/advisories/new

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
| Payments | `src/payments.ts` is a dual-rail x402 paywall (USDC on Base and on Solana). It builds the 402 challenge and forwards the client's `X-PAYMENT` payload to the rail's facilitator for verify and settle. The server holds only public receiving addresses (`PAY_TO_ADDRESS`, `SOLANA_PAY_TO_ADDRESS`) and the public fee-payer address. It holds no private key and signs nothing. | The payment signatures (secp256k1 ECDSA on Base, Ed25519 on Solana) are made by the buyer's wallet and checked by the facilitator and the chain. They stay quantum-vulnerable until Ethereum and Solana change their account schemes; this repository follows when they do. |
| Podcast Index auth | `src/podcastindex.ts` sends the `Authorization` header the Podcast Index API defines: SHA-1 of the key, the secret and a timestamp, over HTTPS. The API key and secret come from `PODCAST_INDEX_KEY` and `PODCAST_INDEX_SECRET`. | Not a free choice: the upstream protocol mandates SHA-1. The secret is an input and is never sent, and recovering it from the digest needs a preimage attack, which SHA-1 still resists. It moves when Podcast Index offers a stronger scheme. |
| Example client | `examples/agent-client.ts` reads a testnet wallet key from `PRIVATE_KEY` in the environment and never prints or stores it. | Use a funded testnet key only. |

Dates that apply: NIST IR 8547 (final, October 2026) deprecates quantum-vulnerable signatures and key establishment (RSA, ECDSA, EdDSA, ECDH) after 2030 and disallows them after 2035, and disallows 112-bit symmetric ciphers in 2030. CNSA 2.0 requires quantum-resistant algorithms in new US National Security System acquisitions from 2027-01-01. AES-256 and SHA-256 or stronger keep their security margin against quantum search.

Report a weakness in this section the same way as any other vulnerability. To re-run the scan: `node scripts/pq-scan.mjs <path-to-this-repo>` from [nirholas/three.ws](https://github.com/nirholas/three.ws).
<!-- pq-crypto:end -->
