# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Fixed

- `x402-deploy --version` reports the version from `package.json` instead of a hardcoded `0.1.0`.
- `npm run ci` uses npm instead of pnpm, so it runs in a clone that was installed with `npm ci`.
- Gateway settles every verified payment through the facilitator `/settle` endpoint and releases the paid resource only after settlement succeeds.
- Gateway rejects a payment authorization that already bought a request (replay guard keyed on the EIP-3009 nonce) and lets a client retry after a failed settlement.
- Gateway sends the facilitator the standard `paymentPayload` and `paymentRequirements` bodies (the previous request failed to serialize a BigInt and never verified).
- Bundled facilitator binds `/verify` and `/settle` to the supplied payment requirements (chain, asset, recipient, amount, expiry).
- Bundled facilitator uses `REDIS_URL`: it records every settled authorization in its nonce store (Redis when `REDIS_URL` is set, shared across instances; in-memory otherwise) and `/verify` refuses an authorization that was already settled. Startup logs which store is in use. Before, `REDIS_URL` was read by nothing and a settled payment could pass `/verify` again.

## [1.0.0] - 2026-02-11

### Added

- Initial release
