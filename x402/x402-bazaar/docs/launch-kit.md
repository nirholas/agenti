# Launch kit (drafts)

Drafts for the owner to edit and post. Nothing has been posted. No numbers here are
claims about adoption; the only figures are catalog sizes measured on 2026-12-14.

## Checklist before posting

- [ ] `@nirholas/x402-bazaar` published to npm, `npx -y @nirholas/x402-bazaar` works on a clean machine
- [ ] A public deployment is live (remote `/mcp` URL to share)
- [ ] README read top to bottom on GitHub; social preview image uploaded
- [ ] Issues triaged, a few good-first-issues open
- [ ] Posting time chosen (weekday morning US Eastern for HN)

## Show HN

**Title:** Show HN: x402 Bazaar – Search every paid API and MCP tool AI agents can buy over x402, merged across facilitators

**First comment:**

> Every x402 facilitator keeps its own list of what is for sale, so an agent only ever sees one slice of the market and pays whatever that slice charges. The Bazaar merges PayAI, Coinbase CDP and any facilitator you add into one deduplicated catalog, HTTP APIs and MCP tools side by side.
>
> A live, searchable market for every paid API and MCP tool an AI agent can buy with x402, merged across every facilitator into one catalog. Search by capability, provider or type; see the exact price, network and recipient; pay any endpoint in one click.
>
> It runs as an MCP server (`npx -y @nirholas/x402-bazaar`), a REST API and a small website, and
> self-hosts on Node, Docker or Cloudflare Workers. Requests read a cached snapshot of
> the catalog, never the facilitators, so it scales by caching rather than by fan-out.
> Apache-2.0. The live version is at https://three.ws/bazaar. Feedback on the data model
> welcome, especially from people running x402 endpoints.

## X / Bluesky / Farcaster thread

1. Search every paid API and MCP tool an AI agent can buy over x402. Open source, Apache-2.0: https://github.com/nirholas/x402-bazaar
2. Every x402 facilitator keeps its own list of what is for sale, so an agent only ever sees one slice of the market and pays whatever that slice charges. The Bazaar merges PayAI, Coinbase CDP and any facilitator you add into one deduplicated catalog, HTTP APIs and MCP tools side by side.
3. Agents get it as an MCP server: `npx -y @nirholas/x402-bazaar`. Tools: search_services, list_services, get_service, service_context, catalog_status.
4. Humans get the page: https://three.ws/bazaar
5. Siblings: x402 Providers https://github.com/nirholas/x402-providers · x402 Arbitrage https://github.com/nirholas/x402-arbitrage

Media: a screen recording of https://three.ws/bazaar (search, open a listing, pay flow up to the wallet prompt).

## Reddit

- r/mcp: "x402 Bazaar: an MCP server for search every paid API and MCP tool AI agents can buy over x402, merged across facilitators."
- r/ethdev or r/solanadev: lead with the x402 angle (HTTP 402 + stablecoins), link the repo.
- r/LocalLLaMA: only if pitched as a tool for local agents (stdio MCP, no API key).

Body: the README's first two paragraphs, the install line, and a link. Read each
subreddit's self-promotion rules first.

## LinkedIn

Search every paid API and MCP tool an AI agent can buy over x402.

A live, searchable market for every paid API and MCP tool an AI agent can buy with x402, merged across every facilitator into one catalog. Search by capability, provider or type; see the exact price, network and recipient; pay any endpoint in one click.

Open source (Apache-2.0): https://github.com/nirholas/x402-bazaar

## Long-form outline (dev.to / blog)

1. The problem: x402 discovery is split per facilitator.
2. What the catalog looks like (v1 vs v2 listings, CAIP-2 networks, atomic amounts).
3. Normalizing prices: why an 18-decimal token must never be priced as USDC.
4. Scaling: snapshot instead of fan-out; one sweep feeding many deployments.
5. Exposing it to agents: one tool definition served over stdio MCP, HTTP MCP, REST and OpenAPI.
6. What is next (ROADMAP.md).

## Product Hunt

- **Tagline (60 chars):** Search every paid API and MCP tool AI agents can buy over x4
- **Description:** A live, searchable market for every paid API and MCP tool an AI agent can buy with x402, merged across every facilitator into one catalog. Search by capability, provider or type; see the exact price, network and recipient; pay any endpoint in one click.
- **Topics:** Developer Tools, Artificial Intelligence, Crypto
- **First comment:** the Show HN comment above.
