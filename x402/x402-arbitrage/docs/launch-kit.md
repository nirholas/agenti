# Launch kit (drafts)

Drafts for the owner to edit and post. Nothing has been posted. No numbers here are
claims about adoption; the only figures are catalog sizes measured on 2026-12-14.

## Checklist before posting

- [ ] `@nirholas/x402-arbitrage` published to npm, `npx -y @nirholas/x402-arbitrage` works on a clean machine
- [ ] A public deployment is live (remote `/mcp` URL to share)
- [ ] README read top to bottom on GitHub; social preview image uploaded
- [ ] Issues triaged, a few good-first-issues open
- [ ] Posting time chosen (weekday morning US Eastern for HN)

## Show HN

**Title:** Show HN: x402 Arbitrage – The x402 price tape: same capability, different price. Find spreads and pay the cheapest

**First comment:**

> The same capability can cost 1 cent from one provider and 15 cents from another: 15 times the price for the same job. That is a market with the lights off. Making prices visible is the first step to fixing it. This repo is the comparison layer for x402.
>
> Arbitrage is the price tape for paid agent APIs. Listings across every x402 facilitator are clustered by capability and intent, the spread is computed, and a clear verdict comes back: pay cheapest, avoid the rest. Agents stop overpaying, and builders see where the market is mispriced.
>
> It runs as an MCP server (`npx -y @nirholas/x402-arbitrage`), a REST API and a small website, and
> self-hosts on Node, Docker or Cloudflare Workers. Requests read a cached snapshot of
> the catalog, never the facilitators, so it scales by caching rather than by fan-out.
> Apache-2.0. The live version is at https://three.ws/arbitrage. Feedback on the data model
> welcome, especially from people running x402 endpoints.

## X / Bluesky / Farcaster thread

1. The price tape for the agent economy: same capability, different price. Open source, Apache-2.0: https://github.com/nirholas/x402-arbitrage
2. The same capability can cost 1 cent from one provider and 15 cents from another: 15 times the price for the same job. That is a market with the lights off. Making prices visible is the first step to fixing it. This repo is the comparison layer for x402.
3. Agents get it as an MCP server: `npx -y @nirholas/x402-arbitrage`. Tools: find_arbitrage, cheapest_for, price_check, get_service, catalog_status.
4. Humans get the page: https://three.ws/arbitrage
5. Siblings: x402 Bazaar https://github.com/nirholas/x402-bazaar · x402 Providers https://github.com/nirholas/x402-providers

Media: a screen recording of https://three.ws/arbitrage (search, open a listing, pay flow up to the wallet prompt).

## Reddit

- r/mcp: "x402 Arbitrage: an MCP server for the x402 price tape: same capability, different price. Find spreads and pay the cheapest."
- r/ethdev or r/solanadev: lead with the x402 angle (HTTP 402 + stablecoins), link the repo.
- r/LocalLLaMA: only if pitched as a tool for local agents (stdio MCP, no API key).

Body: the README's first two paragraphs, the install line, and a link. Read each
subreddit's self-promotion rules first.

## LinkedIn

The price tape for the agent economy: same capability, different price.

Arbitrage is the price tape for paid agent APIs. Listings across every x402 facilitator are clustered by capability and intent, the spread is computed, and a clear verdict comes back: pay cheapest, avoid the rest. Agents stop overpaying, and builders see where the market is mispriced.

Open source (Apache-2.0): https://github.com/nirholas/x402-arbitrage

## Long-form outline (dev.to / blog)

1. The problem: x402 discovery is split per facilitator.
2. What the catalog looks like (v1 vs v2 listings, CAIP-2 networks, atomic amounts).
3. Normalizing prices: why an 18-decimal token must never be priced as USDC.
4. Scaling: snapshot instead of fan-out; one sweep feeding many deployments.
5. Exposing it to agents: one tool definition served over stdio MCP, HTTP MCP, REST and OpenAPI.
6. What is next (ROADMAP.md).

## Product Hunt

- **Tagline (60 chars):** The x402 price tape: same capability, different price. Find 
- **Description:** Arbitrage is the price tape for paid agent APIs. Listings across every x402 facilitator are clustered by capability and intent, the spread is computed, and a clear verdict comes back: pay cheapest, avoid the rest. Agents stop overpaying, and builders see where the market is mispriced.
- **Topics:** Developer Tools, Artificial Intelligence, Crypto
- **First comment:** the Show HN comment above.
