# Getting started with modelcontextprotocol.name

x402 payment-facilitator content for the modelcontextprotocol.name domain: TypeScript facilitator source and the Sperax facilitator listing.

## Run the facilitator

Requires Node 22.20 or later (or 24.5 or later) and pnpm.

```bash
git clone https://github.com/nirholas/modelcontextprotocol.name.git
cd modelcontextprotocol.name/x402-facilitator
pnpm install
cp .env.example .env   # set FACILITATOR_PRIVATE_KEY and BASE_RPC_URL
pnpm dev
```

## Verify the install

```bash
curl http://localhost:3402/health
pnpm test
pnpm typecheck
```

## Next steps

- [Examples](./examples.md) shows runnable snippets.
- The [README](https://github.com/nirholas/modelcontextprotocol.name#readme) is the complete reference.
- Found a problem? [Open an issue](https://github.com/nirholas/modelcontextprotocol.name/issues).
