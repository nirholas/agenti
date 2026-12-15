# Contributing to x402 Providers

1. `npm install` (Node 22+), then `npm run check` (lint, tests, pack). Tests run offline against a real-data fixture.
   Optional: `git config core.hooksPath .githooks` runs the lint before each commit.
2. `node bin/cli.js serve` runs the site, REST API and MCP server on http://localhost:8787.
3. The catalog core in `src/core/` and `src/tools.js` is shared verbatim with
   [x402-bazaar](https://github.com/nirholas/x402-bazaar), [x402-providers](https://github.com/nirholas/x402-providers)
   and [x402-arbitrage](https://github.com/nirholas/x402-arbitrage). Send core fixes to all three.
4. Keep tools read-only, schemas strict (`additionalProperties: false`, bounded strings and numbers),
   and every number derived from the catalog: no invented signals.
5. Commits: imperative subject, why in the body. License: Apache-2.0 (contributions accepted under it).
