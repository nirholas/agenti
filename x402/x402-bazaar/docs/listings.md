# Directory and registry entries (drafts)

Ready to paste. Submitting is the owner's call; nothing here has been submitted.
Prerequisite for most: `@nirholas/x402-bazaar` published to npm.

## Shared copy

- **Name:** x402 Bazaar
- **One-liner:** Search every paid API and MCP tool AI agents can buy over x402, merged across facilitators.
- **Short description:** A live, searchable market for every paid API and MCP tool an AI agent can buy with x402, merged across every facilitator into one catalog. Search by capability, provider or type; see the exact price, network and recipient; pay any endpoint in one click.
- **Tags:** x402, mcp, mcp-server, model-context-protocol, ai-agents, agentic-commerce, agent-payments, paid-api, usdc, stablecoin, micropayments, http-402
- **Install:** `npx -y @nirholas/x402-bazaar` (stdio MCP) · remote `/mcp` on a deployment
- **Repo:** https://github.com/nirholas/x402-bazaar · **License:** Apache-2.0 · **Live:** https://three.ws/bazaar
- **Tools:** search_services, list_services, get_service, service_context, catalog_status

## MCP Registry (registry.modelcontextprotocol.io)

`server.json` is in the repo root (name `io.github.nirholas/x402-bazaar`, matching `mcpName` in package.json).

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
- [nirholas/x402-bazaar](https://github.com/nirholas/x402-bazaar) 📇 ☁️ 🏠 - Search every paid API and MCP tool AI agents can buy over x402, merged across facilitators.
```

## awesome-x402 lists

Search GitHub for `awesome-x402` and use the list's own format. Entry:

```md
- [x402 Bazaar](https://github.com/nirholas/x402-bazaar) - Search every paid API and MCP tool AI agents can buy over x402, merged across facilitators.
```

## Claude Code plugin marketplaces

Users can already install from this repo:

```sh
/plugin marketplace add nirholas/x402-bazaar
/plugin install x402-bazaar@x402-bazaar
```

## x402 Bazaar (facilitator discovery)

A hosted deployment with `PAYTO_BASE` / `PAYTO_SOLANA` set serves `/.well-known/x402`
and x402 metadata on every priced route, so facilitators that crawl discovery can list it.
