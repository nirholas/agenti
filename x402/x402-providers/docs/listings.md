# Directory and registry entries (drafts)

Ready to paste. Submitting is the owner's call; nothing here has been submitted.
Prerequisite for most: `@nirholas/x402-providers` published to npm.

## Shared copy

- **Name:** x402 Providers
- **One-liner:** Provider pages for the x402 economy: every operator's endpoints, prices, venues and signals.
- **Short description:** Provider pages are the trust layer for paid agent APIs. Every endpoint a host exposes, its pricing, categories, which facilitators list it and listing-quality signals, on one page, so a raw URL that happened to return HTTP 402 becomes a known entity you can evaluate before routing real money to it.
- **Tags:** x402, mcp, mcp-server, model-context-protocol, ai-agents, agentic-commerce, agent-payments, paid-api, usdc, stablecoin, micropayments, http-402
- **Install:** `npx -y @nirholas/x402-providers` (stdio MCP) · remote `/mcp` on a deployment
- **Repo:** https://github.com/nirholas/x402-providers · **License:** Apache-2.0 · **Live:** https://three.ws/providers
- **Tools:** list_providers, get_provider, compare_providers, get_service, catalog_status

## MCP Registry (registry.modelcontextprotocol.io)

`server.json` is in the repo root (name `io.github.nirholas/x402-providers`, matching `mcpName` in package.json).

```sh
npm publish --access public
mcp-publisher login github
mcp-publisher publish
```

## Smithery

`smithery.yaml` is in the repo root. Add the GitHub repo at https://smithery.ai/new.

## Glama, PulseMCP, mcp.so

Submit the repo URL. Glama and PulseMCP index from GitHub and the MCP Registry;
mcp.so has a submit form. Use the shared copy above.

## awesome-mcp-servers (punkpeye/awesome-mcp-servers)

Section: **Finance & Fintech** (or **Search** for the Bazaar). Entry:

```md
- [nirholas/x402-providers](https://github.com/nirholas/x402-providers) 📇 ☁️ 🏠 - Provider pages for the x402 economy: every operator's endpoints, prices, venues and signals.
```

## awesome-x402 lists

Search GitHub for `awesome-x402` and use the list's own format. Entry:

```md
- [x402 Providers](https://github.com/nirholas/x402-providers) - Provider pages for the x402 economy: every operator's endpoints, prices, venues and signals.
```

## Claude Code plugin marketplaces

Users can already install from this repo:

```sh
/plugin marketplace add nirholas/x402-providers
/plugin install x402-providers@x402-providers
```

## x402 Bazaar (facilitator discovery)

A hosted deployment with `PAYTO_BASE` / `PAYTO_SOLANA` set serves `/.well-known/x402`
and x402 metadata on every priced route, so facilitators that crawl discovery can list it.
