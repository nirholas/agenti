# Roadmap

What is planned, roughly in order. Nothing here is a promise or a date. Open an issue
to argue for or against an item.

## Next

- Publish `@nirholas/x402-providers` to npm and list the server in the MCP Registry.
- A hosted public deployment with a snapshot refreshed on a timer, so remote MCP
  clients (ChatGPT, Claude.ai, Grok) get a URL without self-hosting.
- More facilitators in the default set as they publish `/discovery/resources`.

## Later

- Measured reliability signals per provider (uptime and latency from scheduled
  probes), clearly separated from the listing-quality signals computed today.
- Price history: keep snapshots over time so spreads and price changes can be charted.
- More stablecoins and networks in the USD table as facilitators list them.
- Typed declarations (`.d.ts`) for the library entry points.

## Not planned

- Holding funds or paying on a user's behalf from a server. Payments stay in the
  user's own wallet through the x402 pay modal or the agent's own x402 client.
