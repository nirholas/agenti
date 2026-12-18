# x402 correctness checklist

What a correct x402 v2 seller, buyer and facilitator must do, written as checks you can test. Every nirholas x402 repo is held to this list. If code and this list disagree, the code is wrong or this list is, and one of them gets fixed in the same commit.

Sources, pinned: [coinbase/x402 `specs/`](https://github.com/coinbase/x402/tree/0e6e8c55d86b4f14234fb6e49a4052074fb93e57/specs) at `0e6e8c5` (2026-10-15): `x402-specification-v2.md`, `transports-v2/http.md`, `transports-v2/mcp.md`, `schemes/exact/scheme_exact_evm.md`, `schemes/exact/scheme_exact_svm.md`, `extensions/*.md`. SDK: `@x402/*` 2.34.0. Read the spec section before changing payment code; quote it in the commit when a fix depends on it.

## 1. Use the SDK unless you are the SDK

- Sellers use `@x402/express`, `@x402/hono`, `@x402/next` or `x402ResourceServer` from `@x402/core/server`. Buyers use `@x402/fetch`, `@x402/axios` or `x402Client`. MCP uses `@x402/mcp`. Schemes come from `@x402/evm` and `@x402/svm`.
- Hand-written verification is allowed only in a repo whose product *is* a facilitator or scheme. It must then pass the attack list in section 6, and say in its README which spec sections it implements.
- Pin every `@x402/*` package to the same version. Mixed versions (`^2.13` next to `^2.34`) have shipped broken type guards before.

## 2. Wire format (HTTP)

| Header | Direction | Body |
| --- | --- | --- |
| `PAYMENT-REQUIRED` | seller → buyer, with status 402 | base64(JSON `PaymentRequired`) |
| `PAYMENT-SIGNATURE` | buyer → seller | base64(JSON `PaymentPayload`) |
| `PAYMENT-RESPONSE` | seller → buyer, on the paid response | base64(JSON `SettlementResponse`) |

- `x402Version` is `2`. `X-PAYMENT` / `X-PAYMENT-RESPONSE` are v1. A v2 seller may also accept v1, but it must say so and test it.
- `PaymentRequired` = `{ x402Version, error?, resource: {url, description, mimeType}, accepts: PaymentRequirements[], extensions? }`.
- `PaymentRequirements` = `{ scheme, network, amount, asset, payTo, maxTimeoutSeconds, extra }`. `amount` is a **string of atomic units** (USDC has 6 decimals, so $0.01 = `"10000"`). `network` is **CAIP-2**: `eip155:8453` (Base), `eip155:42161` (Arbitrum), `eip155:84532` (Base Sepolia), `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp` (Solana mainnet), `solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1` (devnet). Names like `base` or `solana-mainnet` are v1.
- `PaymentPayload` = `{ x402Version, resource?, accepted: PaymentRequirements, payload, extensions? }`. `accepted` echoes ONE entry of `accepts`.
- Expose the three headers in CORS (`Access-Control-Expose-Headers: PAYMENT-REQUIRED, PAYMENT-RESPONSE`) and allow `PAYMENT-SIGNATURE` in `Access-Control-Allow-Headers`, or browsers can't pay.
- Status codes: 402 when payment is missing or failed, 400 for a malformed payload, 200 only after settlement succeeded.

## 3. Seller (resource server) musts

1. **Never trust `accepted`.** Match it against requirements the server builds itself for this route. Check scheme, network, asset, payTo and amount all equal. The client picks which entry, never what the entry says.
2. **Bind the payment to the route.** A payload made for `/cheap` must not unlock `/expensive`. Different price or payTo per route means the match in (1) fails.
3. **Verify, then do the work, then settle, then release.** If settlement fails, return 402 with a failing `PAYMENT-RESPONSE` and **no paid content**. For MCP: `isError: true` and no tool output. Never return content on `settlement_pending`. Hold it until the pending transaction is reconciled, or refuse.
4. **One payment, one response.** Concurrent requests with the same payload must yield one success. Keep a settled/in-flight set keyed by the EVM `(from, nonce)` or the Solana transaction, for at least `maxTimeoutSeconds` (120 s minimum on Solana).
5. **`maxTimeoutSeconds`** is small (60 s is the reference). Reject `validBefore` further out than now + maxTimeoutSeconds + slack.
6. **No price from the request.** The price comes from server config or a server-side quote, never from a query string, header or body the buyer controls.
7. **Fail closed.** Facilitator down, RPC error, unknown network: answer 402 or 503, never 200.
8. **Mainnet config is explicit.** Mainnet needs `NETWORK` and `PAY_TO` set on purpose. A testnet default that silently goes live, or a mainnet default that runs in `npm test`, are both bugs.

## 4. Facilitator musts (`/verify`, `/settle`, `/supported`)

EVM `exact` with EIP-3009 (spec scheme_exact_evm §1):
- Recover the EIP-712 signature to `authorization.from`. The domain is `{ name, version, chainId, verifyingContract: asset }`. Read `name`/`version` from `extra`, and check them against the chain. **Base and Arbitrum mainnet USDC is `"USD Coin"`/`"2"`; Base Sepolia USDC is `"USDC"`/`"2"`.** Verified on chain 2026-12-18. Code that hardcodes `"USDC"` passes every testnet test and fails every mainnet payment.
- `authorization.to == payTo`, `value == amount` (exact, not ≥), `validAfter <= now < validBefore`, the token and chain match, and the balance is sufficient. Simulate `transferWithAuthorization` before broadcasting.
- Smart-account payers: verify with ERC-1271/ERC-6492 (viem `verifyTypedData` on a public client does both), not bare `ecrecover`.
- Settlement: wait for a receipt with `status == success`. On a broadcast with no receipt, return `settlement_pending` **with the hash**. Never return a final failure with an empty transaction, because the payer will sign again and pay twice.
- Never retry a `/settle` blindly after a 5xx or timeout. Look the nonce up on chain (`authorizationState(from, nonce)`) first.

EVM `exact` with Permit2 (§2): the spender is the `x402ExactPermit2Proxy` (`0x402085c248EeA27D92E8b30b2C58ed07f9E20001`, deployed on Base mainnet), `witness.to == payTo`, deadline and `validAfter` checked, allowance below the amount returns 412 `PERMIT2_ALLOWANCE_REQUIRED`.

SVM `exact` (scheme_exact_svm §1–4): exactly one `TransferChecked` to the payTo's ATA for the mint and amount; the fee payer is never an authority, source or delegate; resolve ALTs; cap compute; allowlist programs; confirm on chain after settle; keep a 120 s duplicate-settlement cache.

`/supported` lists exactly the `(x402Version, scheme, network)` kinds the facilitator can settle right now (gas wallet funded, RPC reachable). Advertising Base while the gas wallet holds 0 ETH is a lie that makes every Base payment fail.

## 5. Buyer musts

- Pick from `accepts` only what the wallet supports; refuse unknown networks or assets.
- Enforce a spending cap per call and per period *before* signing, and refuse `amount` above it. Show the amount, asset, network and payee before the first payment in a session.
- Fresh random 32-byte nonce per EVM payment; `validBefore` no later than now + `maxTimeoutSeconds`.
- On `settlement_pending`, do not sign again. Poll the transaction or the nonce state.
- Keys come from the environment or a keystore, never from code, logs or MCP tool arguments.

## 6. Attacks every seller and facilitator is tested against

A repo is not done until its tests show each of these rejected (or N/A, with the reason):

| id | attack | expected |
| --- | --- | --- |
| A1 | no `PAYMENT-SIGNATURE` | 402 + valid base64 `PAYMENT-REQUIRED` |
| A2 | malformed base64 / JSON / oversized header (>16 KB) | 400 or 402, no crash |
| A3 | `accepted.amount` one atomic unit low | rejected |
| A4 | `accepted.payTo` changed to the attacker | rejected |
| A5 | wrong asset (a look-alike token) | rejected |
| A6 | wrong network (testnet payment to a mainnet route) | rejected |
| A7 | signature by a different key than `from` | rejected |
| A8 | expired `validBefore` / future `validAfter` | rejected |
| A9 | same payload replayed after success | rejected, no second response |
| A10 | same payload sent twice concurrently | exactly one 200 |
| A11 | payment for route A sent to route B | rejected |
| A12 | facilitator settle fails or times out | no paid content, 402 or 503 |
| A13 | `x402Version: 1` payload to a v2-only route | rejected with `invalid_x402_version` |
| A14 | price parameter injected via query, header or body | ignored |

Unit tests mock the facilitator for A1–A14. At least one test per repo runs real signatures against a local fork (anvil `--fork-url` Base mainnet, or `solana-test-validator --clone` the USDC mint) with the **mainnet** asset address and domain name. Never use anvil's default accounts as *payees* on a mainnet fork: they carry EIP-7702 sweeper code there.

## 7. Post-quantum: what is and is not possible

Be exact about this in docs. Overclaiming is a bug.

- **Not PQ, and we can't change it:** the payment signature itself. USDC `transferWithAuthorization` checks secp256k1 ECDSA; Solana checks Ed25519. A quantum attacker who recovers a payer's key can spend that payer's USDC no matter what x402 does.
- **PQ now, inside the spec:**
  - *Signed offers and receipts.* The `offer-receipt` extension allows `format: "jws"` with any `alg`. Sign with **ML-DSA-65** (FIPS 204, `@noble/post-quantum`), alone or hybrid with Ed25519 (both signatures must verify). A buyer can keep a receipt that stays unforgeable after secp256k1 falls.
  - *Attestations, ledgers and audit logs.* Sign with ML-DSA-65 and hash-chain with SHA-256 or SHA3-256. HMAC-SHA-256 is already quantum-safe for integrity (Grover leaves 128-bit security), so it doesn't need replacing.
  - *Transport.* TLS key exchange `X25519MLKEM768`. Cloudflare serves it by default. Node 24+ (OpenSSL 3.5) offers it by default. Check with `openssl s_client -groups X25519MLKEM768`.
- **PQ payer (research, mark as experimental):** a smart account whose ERC-1271 `isValidSignature` checks ML-DSA can pay x402 `exact` through EIP-3009 or Permit2, because USDC v2.2 and Permit2 accept ERC-1271 signatures. Gas is high (ML-DSA-44 verify in Solidity is about 1.4 M gas, measured in nirholas/pq-agent-wallets on BSC), and the facilitator must verify through ERC-1271. Prototype only until audited.

## 8. Definition of done for a repo

1. Dependencies current: `@x402/*` at one shared latest version, no `npm audit` high or critical, lockfile committed, and a clean `npm ci` (or pnpm frozen install) passes.
2. Typecheck, lint and tests pass locally. Section 6 is covered.
3. A fork test with mainnet addresses passes.
4. The README states truthfully: networks, assets, prices, what is simulated, what is PQ, and what still needs a funded wallet.
5. No secrets in git. No private key in product code paths except an explicit, documented signer.
6. Mainnet go-live (deploy, funded wallets, first real payment) waits for the owner's OK and is recorded with the transaction hash.
