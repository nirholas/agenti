# Security policy

## Reporting a vulnerability

Open a private security advisory at https://github.com/nirholas/papertrade-x402/security/advisories/new, or contact the maintainer through the address in `/.well-known/security.txt`. Please do not file public issues for vulnerabilities.

## Scope and design

- This service never holds a private key and never signs or sends a transaction. It only returns payment requirements, forwards payments to the PayAI facilitator for verification, and settles after a successful response.
- `X402_SOLANA_PAY_TO` and `X402_BASE_PAY_TO` are public receive addresses read from the environment. Treat changes to them as sensitive: anyone who can edit them redirects revenue.
- All upstream strings are rendered with `textContent` on the landing page, and a strict CSP forbids inline script.
- The service is read-only against Papertrade. Calls that fail validation (400) or upstream (502) are not settled.
- Not affiliated with Papertrade. High leverage can lose your whole margin; nothing here is financial advice.

<!-- pq-crypto:start -->
## Cryptography and post-quantum readiness

Reviewed 2026-12-10 against NIST FIPS 203 (ML-KEM), FIPS 204 (ML-DSA) and FIPS 205 (SLH-DSA), NIST IR 8547 and NSA CNSA 2.0.

| Area | What this repository uses | Quantum status |
|---|---|---|
| Transport (Node.js) | TLS comes from the OpenSSL bundled with Node. `engines.node` is `^22.20.0 \|\| >=24.5.0`. | Node 22.20+ and 24.5+ bundle OpenSSL 3.5, which offers the hybrid X25519MLKEM768 key exchange (X25519 plus ML-KEM-768, FIPS 203) by default. Node 18 and 20 are end of life and bundle OpenSSL 3.0, which cannot negotiate it. |
| Solana keys | Solana accounts and transactions are signed with Ed25519. | Quantum-vulnerable. NIST IR 8547 deprecates EdDSA after 2030 and disallows it after 2035. Account keys can only move to a post-quantum scheme through a Solana protocol change; this repository will follow one when it ships. |
| EVM keys | EVM accounts and transactions are signed with secp256k1 ECDSA. | Quantum-vulnerable, on the same IR 8547 dates as ECDSA. Only an Ethereum protocol change (for example account abstraction with a post-quantum verifier) can move account keys. |

Dates that apply: NIST IR 8547 (final, October 2026) deprecates quantum-vulnerable signatures and key establishment (RSA, ECDSA, EdDSA, ECDH) after 2030 and disallows them after 2035, and disallows 112-bit symmetric ciphers in 2030. CNSA 2.0 requires quantum-resistant algorithms in new US National Security System acquisitions from 2027-01-01. AES-256 and SHA-256 or stronger keep their security margin against quantum search.

Report a weakness in this section the same way as any other vulnerability. To re-run the scan: `node scripts/pq-scan.mjs <path-to-this-repo>` from [nirholas/three.ws](https://github.com/nirholas/three.ws).
<!-- pq-crypto:end -->
