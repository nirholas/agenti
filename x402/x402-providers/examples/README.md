# Examples

Each script runs offline against a snapshot file, or against the live catalog
without one. From a clone:

```sh
npm ci
X402_CATALOG_FILE=test/fixtures/catalog.json node examples/search.mjs "token price"
node examples/arbitrage.mjs              # live sweep (a few seconds)
node examples/providers.mjs
node examples/mcp-stdio-client.mjs       # MCP over stdio, no SDK
npx -y @nirholas/x402-providers serve & sh examples/http.sh
```

The `.mjs` examples import `@nirholas/x402-providers` by name, so they also work copied into
any project that depends on the package. `test/examples.test.js` runs every one.
