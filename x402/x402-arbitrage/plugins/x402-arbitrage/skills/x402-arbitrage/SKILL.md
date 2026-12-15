---
name: x402-arbitrage
description: x402 Arbitrage for AI agents. The x402 price tape: same capability, different price. Find spreads and pay the cheapest. Use when an agent needs to find, evaluate or price paid APIs and MCP tools sold over the x402 protocol (HTTP 402 + USDC), before paying for one.
---

# x402 Arbitrage

Arbitrage is the price tape for paid agent APIs. Listings across every x402 facilitator are clustered by capability and intent, the spread is computed, and a clear verdict comes back: pay cheapest, avoid the rest. Agents stop overpaying, and builders see where the market is mispriced.

## When to use

The same capability can cost 1 cent from one provider and 15 cents from another: 15 times the price for the same job. That is a market with the lights off. Making prices visible is the first step to fixing it. This repo is the comparison layer for x402.

## Tools (MCP server `x402-arbitrage`)

| Tool | What it does |
| --- | --- |
| `find_arbitrage` | Live price spreads across the x402 market: listings clustered by capability (same MCP tool, same service, same endpoint), with the cheapest and priciest provider, spread % and absolute spread, and a pay-cheapest verdict. |
| `cheapest_for` | Describe a capability in words and get every matching x402 listing ranked by USD price, the cheapest price, the median, and how much the cheapest saves against the median. |
| `price_check` | Check one x402 listing's price against every comparable listing: percentile, peer min/median/max, and cheaper alternatives with the % you would save. |
| `get_service` | Full detail for one x402 listing by resource URL (plus tool_name for MCP listings): every payment option (network, asset, atomic amount, payTo recipient, timeout), the facilitators that list it and the price each quotes, and its input/output schema when published. |
| `catalog_status` | How big and how fresh the merged x402 catalog is: listings and providers, counts per type, network and facilitator, the top category tags, when the snapshot was taken, and any facilitator that failed. |

All tools are read-only. Prices are USD-normalized: 10000 atomic = $0.01.

## Workflow

1. Start broad (find_arbitrage), narrow with filters (type, network, max price, tag).
2. Before paying anything, call `get_service` for the exact payment terms (network, asset, amount, payTo) and input schema.
3. Pay with any x402 client: call the resource, read the 402 challenge, sign, retry with `X-PAYMENT` (v1) or `PAYMENT-SIGNATURE` (v2).
4. If the catalog looks thin, `catalog_status` shows which facilitators answered and when the snapshot was taken.

## Install

```sh
claude mcp add x402-arbitrage -- npx -y @nirholas/x402-arbitrage
```

Live: https://three.ws/arbitrage · Source: https://github.com/nirholas/x402-arbitrage
