# Roadmap

Ideas, not promises, roughly in priority order. Open an issue to discuss one
before starting on it. Shipped work is in [CHANGELOG.md](CHANGELOG.md).

## Next

- **npm package.** Publish `x402-strip-club` so `npx x402-strip-club-mcp` works
  without the `github:` prefix, and list the MCP server in the MCP Registry
  ([server.json](server.json) is ready).
- **Hosted remote MCP endpoint.** A public club with `/mcp` that claude.ai and
  ChatGPT connectors can use without self-hosting.
- **End-to-end devnet test.** A scripted run that pays a real devnet tip from a
  funded test wallet and checks the dance starts.

## Later

- More routines and a documented way to add your own clips.
- Translations of the club interface.
- Other x402 networks (the payment layer is Solana-only today).
- A Postgres-backed multi-instance deployment guide with a load test.

## Not planned

- Explicit content of any kind. The club stays a stylised, clothed dance game.
- A hosted facilitator or a custodial wallet. Clubs settle their own payments.
