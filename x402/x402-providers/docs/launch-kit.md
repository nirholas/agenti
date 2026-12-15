# Launch kit (drafts)

Drafts for the owner to edit and post. Nothing has been posted. No numbers here are
claims about adoption; the only figures are catalog sizes measured on 2026-12-14.

## Checklist before posting

- [ ] `@nirholas/x402-providers` published to npm, `npx -y @nirholas/x402-providers` works on a clean machine
- [ ] A public deployment is live (remote `/mcp` URL to share)
- [ ] README read top to bottom on GitHub; social preview image uploaded
- [ ] Issues triaged, a few good-first-issues open
- [ ] Posting time chosen (weekday morning US Eastern for HN)

## Show HN

**Title:** Show HN: x402 Providers – Provider pages for the x402 economy: every operator's endpoints, prices, venues and signals

**First comment:**

> Anyone can stand up an endpoint that answers 402. Before an agent sends money it needs to know who runs it, what else they sell, how they price, and where they are listed. Provider pages aggregate the merged x402 catalog by operator host and turn it into a profile.
>
> Provider pages are the trust layer for paid agent APIs. Every endpoint a host exposes, its pricing, categories, which facilitators list it and listing-quality signals, on one page, so a raw URL that happened to return HTTP 402 becomes a known entity you can evaluate before routing real money to it.
>
> It runs as an MCP server (`npx -y @nirholas/x402-providers`), a REST API and a small website, and
> self-hosts on Node, Docker or Cloudflare Workers. Requests read a cached snapshot of
> the catalog, never the facilitators, so it scales by caching rather than by fan-out.
> Apache-2.0. The live version is at https://three.ws/providers. Feedback on the data model
> welcome, especially from people running x402 endpoints.

## X / Bluesky / Farcaster thread

1. The trust layer for paid agent APIs: who runs every x402 endpoint. Open source, Apache-2.0: https://github.com/nirholas/x402-providers
2. Anyone can stand up an endpoint that answers 402. Before an agent sends money it needs to know who runs it, what else they sell, how they price, and where they are listed. Provider pages aggregate the merged x402 catalog by operator host and turn it into a profile.
3. Agents get it as an MCP server: `npx -y @nirholas/x402-providers`. Tools: list_providers, get_provider, compare_providers, get_service, catalog_status.
4. Humans get the page: https://three.ws/providers
5. Siblings: x402 Bazaar https://github.com/nirholas/x402-bazaar · x402 Arbitrage https://github.com/nirholas/x402-arbitrage

Media: a screen recording of https://three.ws/providers (search, open a listing, pay flow up to the wallet prompt).

## Reddit

- r/mcp: "x402 Providers: an MCP server for provider pages for the x402 economy: every operator's endpoints, prices, venues and signals."
- r/ethdev or r/solanadev: lead with the x402 angle (HTTP 402 + stablecoins), link the repo.
- r/LocalLLaMA: only if pitched as a tool for local agents (stdio MCP, no API key).

Body: the README's first two paragraphs, the install line, and a link. Read each
subreddit's self-promotion rules first.

## LinkedIn

The trust layer for paid agent APIs: who runs every x402 endpoint.

Provider pages are the trust layer for paid agent APIs. Every endpoint a host exposes, its pricing, categories, which facilitators list it and listing-quality signals, on one page, so a raw URL that happened to return HTTP 402 becomes a known entity you can evaluate before routing real money to it.

Open source (Apache-2.0): https://github.com/nirholas/x402-providers

## Long-form outline (dev.to / blog)

1. The problem: x402 discovery is split per facilitator.
2. What the catalog looks like (v1 vs v2 listings, CAIP-2 networks, atomic amounts).
3. Normalizing prices: why an 18-decimal token must never be priced as USDC.
4. Scaling: snapshot instead of fan-out; one sweep feeding many deployments.
5. Exposing it to agents: one tool definition served over stdio MCP, HTTP MCP, REST and OpenAPI.
6. What is next (ROADMAP.md).

## Product Hunt

- **Tagline (60 chars):** Provider pages for the x402 economy: every operator's endpoi
- **Description:** Provider pages are the trust layer for paid agent APIs. Every endpoint a host exposes, its pricing, categories, which facilitators list it and listing-quality signals, on one page, so a raw URL that happened to return HTTP 402 becomes a known entity you can evaluate before routing real money to it.
- **Topics:** Developer Tools, Artificial Intelligence, Crypto
- **First comment:** the Show HN comment above.
