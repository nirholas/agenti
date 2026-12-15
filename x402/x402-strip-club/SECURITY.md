# Security policy

x402 Strip Club moves real money when it runs with `CLUB_PAYMENTS=x402`, so payment
verification bugs are treated as security issues.

## Reporting

Please report vulnerabilities privately through
[GitHub security advisories](https://github.com/nirholas/x402-strip-club/security/advisories/new).
Do not open a public issue. You should get a reply within a few days.

Useful details: the affected route or file, the configuration you ran
(`/api/health` output), and a minimal reproduction. For payment bugs, a
serialized transaction that the server wrongly accepts or rejects is ideal.

## Scope

In scope:

- Accepting a payment that is not a valid USDC transfer of the full price to `CLUB_PAY_TO`.
- Settling the same payment twice, or issuing a resource without settlement.
- Misuse of the optional fee-payer key (`CLUB_FEE_PAYER_KEY`): any transaction that makes the sponsor sign anything other than paying the fee.
- Injection, path traversal or SSRF in the server, including the RPC proxy.
- Cross-site scripting in the client.

Out of scope: rate limits on public Solana RPC endpoints, demo mode being free
(that is the point of demo mode), and issues in assets loaded from `CLUB_ASSET_ORIGIN`.

## Operating safely

- Keep `CLUB_FEE_PAYER_KEY` in a dedicated wallet holding only the SOL you are
  willing to spend on fees. Never reuse the `CLUB_PAY_TO` wallet's key.
- Use your own RPC endpoint in production.
- Set `CLUB_TRUST_PROXY=1` only behind a proxy that overwrites `X-Forwarded-For`.
