---
'@agenti/sdk': minor
'@agenti/core': minor
'@agenti/mcp': minor
'@agenti/facilitator': minor
'@agenti/a2a': minor
'@agenti/cli': minor
'@agenti/dashboard': minor
'@agenti/treasury': minor
'@agenti/trust': minor
'@agenti/commerce': minor
'@agenti/contracts': minor
'@agenti/server': minor
'@agenti/chain': minor
'@agenti/plugins-registry': minor
'@agenti/plugin-stripe': minor
'@agenti/plugin-bitrefill': minor
'@agenti/plugin-uniswap': minor
'@agenti/plugin-bridge': minor
'@agenti/plugin-paypal': minor
'@agenti/plugin-lightning': minor
---

Build out the roadmap: 25 EVM mainnets with USDC, USDT and native coins, names, gasless and any-token payments; budgets, approvals, reports and compliance helpers; agent identity and trust; payment channels, escrow and netting; provider plugins; a paid-function server; an earnings page; and a launch kit for Agenti Chain.

Breaking: the SDK's Bitrefill functions are removed, because they called endpoints Bitrefill no longer has. Use `@agenti/plugin-bitrefill`. The MCP Bitrefill tools now come from that plugin.
