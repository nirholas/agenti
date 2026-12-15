---
name: x402-providers
description: x402 Providers for AI agents. Provider pages for the x402 economy: every operator's endpoints, prices, venues and signals. Use when an agent needs to find, evaluate or price paid APIs and MCP tools sold over the x402 protocol (HTTP 402 + USDC), before paying for one.
---

# x402 Providers

Provider pages are the trust layer for paid agent APIs. Every endpoint a host exposes, its pricing, categories, which facilitators list it and listing-quality signals, on one page, so a raw URL that happened to return HTTP 402 becomes a known entity you can evaluate before routing real money to it.

## When to use

Anyone can stand up an endpoint that answers 402. Before an agent sends money it needs to know who runs it, what else they sell, how they price, and where they are listed. Provider pages aggregate the merged x402 catalog by operator host and turn it into a profile.

## Tools (MCP server `x402-providers`)

| Tool | What it does |
| --- | --- |
| `list_providers` | Directory of every operator selling paid APIs or MCP tools over x402, aggregated from all facilitators by resource host: listing count, HTTP vs MCP, price band (min/median/max USD), top categories, networks, which facilitators list them, and listing-quality signals. |
| `get_provider` | Profile for one x402 provider host: every endpoint it exposes as a cheap-to-expensive price ladder, its price band, categories, networks, the facilitators that list it, and listing-quality signals (share described, share priced, multi-venue listings). |
| `compare_providers` | Side-by-side comparison of 2 to 6 x402 provider hosts: listing count, price band, categories, networks, facilitators and quality signals, plus which is cheapest and which is broadest. |
| `get_service` | Full detail for one x402 listing by resource URL (plus tool_name for MCP listings): every payment option (network, asset, atomic amount, payTo recipient, timeout), the facilitators that list it and the price each quotes, and its input/output schema when published. |
| `catalog_status` | How big and how fresh the merged x402 catalog is: listings and providers, counts per type, network and facilitator, the top category tags, when the snapshot was taken, and any facilitator that failed. |

All tools are read-only. Prices are USD-normalized: 10000 atomic = $0.01.

## Workflow

1. Start broad (list_providers), narrow with filters (type, network, max price, tag).
2. Before paying anything, call `get_service` for the exact payment terms (network, asset, amount, payTo) and input schema.
3. Pay with any x402 client: call the resource, read the 402 challenge, sign, retry with `X-PAYMENT` (v1) or `PAYMENT-SIGNATURE` (v2).
4. If the catalog looks thin, `catalog_status` shows which facilitators answered and when the snapshot was taken.

## Install

```sh
claude mcp add x402-providers -- npx -y @nirholas/x402-providers
```

Live: https://three.ws/providers · Source: https://github.com/nirholas/x402-providers
