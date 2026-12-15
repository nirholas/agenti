# Directory and registry entries (drafts)

Ready to paste. Submitting is the owner's call; nothing here has been submitted.
Prerequisite for most: `@nirholas/x402-arbitrage` published to npm.

## Shared copy

- **Name:** x402 Arbitrage
- **One-liner:** The x402 price tape: same capability, different price. Find spreads and pay the cheapest.
- **Short description:** Arbitrage is the price tape for paid agent APIs. Listings across every x402 facilitator are clustered by capability and intent, the spread is computed, and a clear verdict comes back: pay cheapest, avoid the rest. Agents stop overpaying, and builders see where the market is mispriced.
- **Tags:** x402, mcp, mcp-server, model-context-protocol, ai-agents, agentic-commerce, agent-payments, paid-api, usdc, stablecoin, micropayments, http-402
- **Install:** `npx -y @nirholas/x402-arbitrage` (stdio MCP) · remote `/mcp` on a deployment
- **Repo:** https://github.com/nirholas/x402-arbitrage · **License:** Apache-2.0 · **Live:** https://three.ws/arbitrage
- **Tools:** find_arbitrage, cheapest_for, price_check, get_service, catalog_status

## MCP Registry (registry.modelcontextprotocol.io)

`server.json` is in the repo root (name `io.github.nirholas/x402-arbitrage`, matching `mcpName` in package.json).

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
- [nirholas/x402-arbitrage](https://github.com/nirholas/x402-arbitrage) 📇 ☁️ 🏠 - The x402 price tape: same capability, different price. Find spreads and pay the cheapest.
```

## awesome-x402 lists

Search GitHub for `awesome-x402` and use the list's own format. Entry:

```md
- [x402 Arbitrage](https://github.com/nirholas/x402-arbitrage) - The x402 price tape: same capability, different price. Find spreads and pay the cheapest.
```

## Claude Code plugin marketplaces

Users can already install from this repo:

```sh
/plugin marketplace add nirholas/x402-arbitrage
/plugin install x402-arbitrage@x402-arbitrage
```

## x402 Bazaar (facilitator discovery)

A hosted deployment with `PAYTO_BASE` / `PAYTO_SOLANA` set serves `/.well-known/x402`
and x402 metadata on every priced route, so facilitators that crawl discovery can list it.
