---
name: x402-bazaar
description: x402 Bazaar for AI agents. Search every paid API and MCP tool AI agents can buy over x402, merged across facilitators. Use when an agent needs to find, evaluate or price paid APIs and MCP tools sold over the x402 protocol (HTTP 402 + USDC), before paying for one.
---

# x402 Bazaar

A live, searchable market for every paid API and MCP tool an AI agent can buy with x402, merged across every facilitator into one catalog. Search by capability, provider or type; see the exact price, network and recipient; pay any endpoint in one click.

## When to use

Every x402 facilitator keeps its own list of what is for sale, so an agent only ever sees one slice of the market and pays whatever that slice charges. The Bazaar merges PayAI, Coinbase CDP and any facilitator you add into one deduplicated catalog, HTTP APIs and MCP tools side by side.

## Tools (MCP server `x402-bazaar`)

| Tool | What it does |
| --- | --- |
| `search_services` | Search every paid API and MCP tool listed across the public x402 facilitators (PayAI, Coinbase CDP, and any configured) in one merged, deduplicated catalog. |
| `list_services` | Browse the merged x402 catalog without a query: "what can an agent pay for?" Filter by type (http/mcp), network, max price, tag or provider host, optionally sorted cheapest first. |
| `get_service` | Full detail for one x402 listing by resource URL (plus tool_name for MCP listings): every payment option (network, asset, atomic amount, payTo recipient, timeout), the facilitators that list it and the price each quotes, and its input/output schema when published. |
| `service_context` | Where one listing's price sits against every comparable listing (same capability, clustered by tool name / service name / URL), its percentile, cheaper alternatives with savings, and how many endpoints its provider runs. |
| `catalog_status` | How big and how fresh the merged x402 catalog is: listings and providers, counts per type, network and facilitator, the top category tags, when the snapshot was taken, and any facilitator that failed. |

All tools are read-only. Prices are USD-normalized: 10000 atomic = $0.01.

## Workflow

1. Start broad (search_services), narrow with filters (type, network, max price, tag).
2. Before paying anything, call `get_service` for the exact payment terms (network, asset, amount, payTo) and input schema.
3. Pay with any x402 client: call the resource, read the 402 challenge, sign, retry with `X-PAYMENT` (v1) or `PAYMENT-SIGNATURE` (v2).
4. If the catalog looks thin, `catalog_status` shows which facilitators answered and when the snapshot was taken.

## Install

```sh
claude mcp add x402-bazaar -- npx -y @nirholas/x402-bazaar
```

Live: https://three.ws/bazaar · Source: https://github.com/nirholas/x402-bazaar
