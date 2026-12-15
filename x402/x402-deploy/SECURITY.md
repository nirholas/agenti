# Security Policy

x402-deploy handles payment verification and wallet addresses for the services it wraps, so please report problems privately.

## Reporting a vulnerability

Do not open a public issue. Use GitHub private vulnerability reporting: <https://github.com/nirholas/x402-deploy/security/advisories/new>. Include the affected command or module, steps to reproduce, the impact, and a suggested fix if you have one. Please allow reasonable time for a fix before public disclosure.

## Supported versions

Only the latest published `@nirholas/x402-deploy` release (currently 0.1.x) receives security fixes. Update with `npm update -g @nirholas/x402-deploy`.

## Security notes for operators

- **Keys.** `x402-deploy init` asks only for a public receiving address (`payment.wallet`). Never put private keys, API secrets or database credentials in `x402.config.json`. Provide provider tokens (`RAILWAY_TOKEN`, `FLY_API_TOKEN`, `VERCEL_TOKEN`) and any signing key your own deployment needs through the platform's secret manager (`fly secrets set`, Railway project variables, Vercel environment variables).
- **Facilitator.** The gateway releases a paid resource only after the facilitator verifies and settles the payment, and it rejects an EIP-3009 authorization nonce that already bought a request. Use a facilitator you trust, set with `payment.facilitator`, or run the one in [`x402-facilitator/`](x402-facilitator/README.md).
- **Prices are server side.** Route prices come from `x402.config.json`; a client can only choose whether to pay.
- **Rate limits.** A route price can carry a `rateLimit` (`{ "requests": 100, "window": "1h" }`) to limit abuse of expensive routes.
- **Network.** Serve the deployed gateway over HTTPS and use a trusted RPC provider.
- **Wallet hygiene.** Use a dedicated wallet for earnings and sweep it regularly to storage you control.

Before production: no secrets in source or config, HTTPS on, route rate limits set, input validation in your own handlers, dependencies up to date.

<!-- pq-crypto:start -->
## Cryptography and post-quantum readiness

Reviewed 2026-12-10 against NIST FIPS 203 (ML-KEM), FIPS 204 (ML-DSA) and FIPS 205 (SLH-DSA), NIST IR 8547 and NSA CNSA 2.0.

| Area | What this repository uses | Quantum status |
|---|---|---|
| Transport (Node.js) | TLS comes from the OpenSSL bundled with Node. `engines.node` is `^22.20.0 \|\| >=24.5.0`. | Node 22.20+ and 24.5+ bundle OpenSSL 3.5, which offers the hybrid X25519MLKEM768 key exchange (X25519 plus ML-KEM-768, FIPS 203) by default. Node 18 and 20 are end of life and bundle OpenSSL 3.0, which cannot negotiate it. |
| Transport (Python) | Python's `ssl` module uses the OpenSSL it was built against. | X25519MLKEM768 needs OpenSSL 3.5 or later: Debian trixie (the current `python:*-slim` base) or Alpine 3.22+. Bookworm-based images ship OpenSSL 3.0 and cannot negotiate it. |
| EVM keys | EVM accounts and transactions are signed with secp256k1 ECDSA. | Quantum-vulnerable, on the same IR 8547 dates as ECDSA. Only an Ethereum protocol change (for example account abstraction with a post-quantum verifier) can move account keys. |

Dates that apply: NIST IR 8547 (final, October 2026) deprecates quantum-vulnerable signatures and key establishment (RSA, ECDSA, EdDSA, ECDH) after 2030 and disallows them after 2035, and disallows 112-bit symmetric ciphers in 2030. CNSA 2.0 requires quantum-resistant algorithms in new US National Security System acquisitions from 2027-01-01. AES-256 and SHA-256 or stronger keep their security margin against quantum search.

Report a weakness in this section the same way as any other vulnerability. To re-run the scan: `node scripts/pq-scan.mjs <path-to-this-repo>` from [nirholas/three.ws](https://github.com/nirholas/three.ws).
<!-- pq-crypto:end -->
