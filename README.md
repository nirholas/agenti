# agenti 

[![GitHub stars](https://img.shields.io/github/stars/nirholas/agenti?style=flat&logo=github)](https://github.com/nirholas/agenti/stargazers) [![Last commit](https://img.shields.io/github/last-commit/nirholas/agenti?style=flat)](https://github.com/nirholas/agenti/commits) [![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen?style=flat)](https://github.com/nirholas/agenti/pulls) [![AI agent friendly](https://img.shields.io/badge/AI%20agents-AGENTS.md%20%2B%20llms.txt-6d5dfc?style=flat)](https://github.com/nirholas/agenti/blob/HEAD/AGENTS.md)

 
**agenti is an MCP server and TypeScript SDK that give AI agents their own crypto wallet, so they can pay x402 APIs, check balances, receive USDC and trade on Solana.** It works with Claude, Cursor, Windsurf and any MCP client, and ships adapters for LangChain, the Vercel AI SDK and ElizaOS. EVM and Solana.

Website: https://agenti.cash

```ts
import { agenti } from '@agenti/sdk'

const agent = agenti({ evm: { privateKey: process.env.AGENT_KEY as `0x${string}` } })
const response = await agent.pay('https://api.example.com/premium-data')
```

If the endpoint answers `402 Payment Required`, the agent signs the payment with its own wallet and retries. Nothing else changes in your code.

## Install

> **Not on npm yet.** The `@agenti/*` packages have not been published (`npm view @agenti/sdk` returns 404), so `npm install @agenti/sdk` and `npx @agenti/mcp` do not work today. The unscoped `agenti` package on npm is an unrelated project. Until the first release, run agenti from a clone. It needs Node.js 22.20 or newer (or 24.5+) and pnpm 9+.

```bash
git clone https://github.com/nirholas/agenti && cd agenti
pnpm install && pnpm build
```

Confirm it works end to end. This starts the MCP server over stdio, lists its tools and fetches a live Bitcoin price (no wallet or key needed):

```bash
pnpm --filter @agenti/examples run 22
```

Then add the server to your MCP client, see [MCP server](#mcp-server-plug-into-any-llm) below.

---

## Vision

Every AI agent will need a wallet. Not a wallet managed by a human, a wallet the agent owns, funded by its work and spent on its needs.

Right now, if an AI agent needs to pay for an API, buy a resource, compensate another agent, or receive payment for its own work, a human has to step in. That breaks autonomy. Agenti removes that bottleneck.

**What is in this repository:**

- **An SDK** so developers can give an agent financial capability: custom LLM loops, LangChain, the Vercel AI SDK and ElizaOS adapters
- **An MCP server** (124 tools, plus optional plugins) so Claude, Cursor, Windsurf and any MCP-compatible client can use money as a native tool without writing code
- **A protocol layer** built on open standards (x402, EIP-3009) so payments interoperate across frameworks, chains and wallets
- **Paywall tooling** to charge other agents for your own API or MCP tools
- **Spending controls**: dollar budgets, human approvals, spending reports and an audit log

The domain is `agenti.cash`. The name is the mission.

---

## Packages

| Package | Description | Source |
|---|---|---|
| `@agenti/core` | Wallet generation for EVM and Solana | [packages/core](./packages/core) |
| `@agenti/sdk` | Developer SDK: pay, receive, balance, Solana trading, x402 gating, framework adapters | [packages/sdk](./packages/sdk) |
| `@agenti/mcp` | MCP server and paid-MCP client, `agenti-mcp` binary | [packages/mcp](./packages/mcp) |
| `@agenti/market` | 59 market, news, DeFi and on-chain data tools | [packages/market](./packages/market) |
| `@agenti/gateway` | Paywall any Express API or MCP server with x402 (Base and Solana) on the official `@x402/*` packages | [packages/gateway](./packages/gateway) |
| `@agenti/facilitator` | Self-hosted x402 facilitator (Ethereum, Base, Arbitrum, Polygon, Solana) | [packages/facilitator](./packages/facilitator) |
| `@agenti/cli` | `agenti send`, `pay` and `balance` from encrypted wallets; `agenti generate` turns a verified contract into an MCP server | [packages/cli](./packages/cli) |
| `@agenti/a2a` | Agent-to-agent merchant helpers | [packages/a2a](./packages/a2a) |
| `@agenti/treasury` | Budgets, approvals, top-up, reports and CSV, webhooks, Safe multisig, audit log, tax and compliance helpers | [packages/treasury](./packages/treasury) |
| `@agenti/conformance` | Attacks a wallet's spending limits in 14 ways and reports which hold. agenti stops all 14 | [packages/conformance](./packages/conformance) |
| `@agenti/trust` | ERC-8004 reputation, DIDs, payment credentials, `.well-known/agent.json`, agent registry, trust checks | [packages/trust](./packages/trust) |
| `@agenti/commerce` | Payment channels, streams, invoices, escrow, negotiation, pipelines, netting, revenue splits | [packages/commerce](./packages/commerce) |
| `@agenti/contracts` | Escrow and M-of-N attestor contracts (Solidity, not audited) | [packages/contracts](./packages/contracts) |
| `@agenti/server` | Turn a function into a paid endpoint, with a live WebSocket spending feed | [packages/server](./packages/server) |
| `@agenti/plugin-*` | Stripe, Bitrefill, Uniswap, Bridge (LI.FI), PayPal, Lightning | [plugins-registry](./packages/plugins-registry) |
| `@agenti/chain` | Launch kit and local devnet for Agenti Chain. No public network exists yet | [packages/chain](./packages/chain) |
| `@agenti/mcp-binance` | Binance MCP server | [packages/mcp-binance](./packages/mcp-binance) |
| `@agenti/simstudio` | Sim Studio MCP server | [packages/simstudio](./packages/simstudio) |
| `agenti` (Python) | x402 client for EVM and Solana, and CrewAI tools, not on PyPI | [packages/sdk-python](./packages/sdk-python) |
| `agenti` (Go) | x402 client, wallet and balances | [packages/sdk-go](./packages/sdk-go) |
| `agenti` (Rust) | x402 client, wallet and balances, not on crates.io | [packages/sdk-rust](./packages/sdk-rust) |

The npm names above are the names the packages will publish under. Inside the clone, import them through the pnpm workspace, as the [examples](./examples) do.

### x402 projects

[`x402/`](./x402) holds copies of 73 x402 projects from the same author: 50 paid services an agent can buy from, plus facilitators, clients, checkout widgets, MCP servers and catalogs. Each one runs on its own, outside the pnpm workspace, and keeps its own license. The [index](./x402/README.md) lists them all.

```bash
node scripts/x402.mjs list
node scripts/x402.mjs run test x402-weather-guard   # install one project and run its tests
```

---

## Quick Start

### Give an agent a wallet

```ts
import { agenti, generateWallet } from '@agenti/sdk'

// Generate a fresh wallet (EVM + Solana in one call)
const wallet = generateWallet()
console.log(wallet.evm.address)    // 0x...  (Base, Arbitrum, Ethereum, Polygon)
console.log(wallet.solana.address) // base58 (Solana mainnet)

// Or load an existing wallet
const agent = agenti({
  evm: { privateKey: '0x...' },
  solana: { privateKey: Uint8Array.from([...]) },
})
```

### Pay for anything

```ts
// Automatic x402 payment, if the server returns 402, agenti pays and retries
const response = await agent.pay('https://api.example.com/data')
const json = await response.json()

// POST with body
const result = await agent.pay('https://ai-service.com/generate', {
  method: 'POST',
  body: JSON.stringify({ prompt: 'summarize this document' }),
})
```

### Check balances

```ts
const balances = await agent.balance()
// [
//   { token: 'USDC', amount: '42.00', chain: 'base' },
//   { token: 'SOL',  amount: '1.5',   chain: 'solana' }
// ]

// Every supported chain in one call. Chains that could not be read are in `errors`, never shown as zero.
const { balances: all, totals, errors } = await agent.balances()
```

### Send to an address or a name

```ts
// ENS, SNS or a plain address. Refuses anything over maxAmount.
await agent.send({ to: 'agent.eth', amount: '5', token: 'USDC', chain: 'base', maxAmount: '10' })
```

### Receive payments

```ts
// Create a payment request
const invoice = await agent.receive({ amount: 5, token: 'USDC', chain: 'base' })
// {
//   id: 'uuid',
//   address: '0x...',
//   amount: '5',
//   token: 'USDC',
//   chain: 'base',
//   expiresAt: Date
// }
```

---

## MCP Server: Plug Into Any LLM

The `@agenti/mcp` package exposes wallet, payment, market-data and Solana tools to any MCP client, with no code. It registers 124 tools, plus those of any plugin you turn on; the full list is in the [`@agenti/mcp` README](./packages/mcp#tools). Every tool that signs something takes its key from the server's environment, never from the model.

The server binary is `packages/mcp/dist/bin.js` after `pnpm build`. Use the absolute path of your clone. Once the package is on npm, replace the command with `npx -y @agenti/mcp`.

### One command

From the clone, after `pnpm build`:

```bash
node packages/cli/dist/index.js mcp install claude-code   # or claude-desktop, cursor, codex
```

This sets a limit of $5 in any 24 hours and $1 per payment. Change it with `--daily` and `--per-payment`. No wallet is connected until you add a key yourself.

### Claude Code by hand

```bash
claude mcp add agenti -- node /absolute/path/to/agenti/packages/mcp/dist/bin.js
```

### Claude Desktop, Cursor, Windsurf

Add this to the client's MCP servers configuration (`claude_desktop_config.json` for Claude Desktop):

```json
{
  "mcpServers": {
    "agenti": {
      "command": "node",
      "args": ["/absolute/path/to/agenti/packages/mcp/dist/bin.js"],
      "env": {
        "AGENTI_EVM_PRIVATE_KEY": "0x...",
        "AGENTI_SOLANA_PRIVATE_KEY": "hex-encoded-64-byte-secret-key"
      }
    }
  }
}
```

Both keys are optional. Read-only tools (prices, TVL, news, token data) work with no wallet. Anything that moves money needs the matching key. `AGENTI_MNEMONIC` is also read, by the wallet-derivation tools. See [Budgets and approvals](#budgets-and-approvals) before you give an agent real money. Optional variables: `SOLANA_RPC_URL`, `HELIUS_API_KEY`, `BITREFILL_API_KEY`, `BSCSCAN_API_KEY`.

### Tool groups

| Group | Example tools |
|---|---|
| Wallet and payments | `get_balance`, `get_all_balances`, `resolve_name`, `pay`, `send`, `create_invoice`, `check_payment`, `verify_payment_receipt`, `sign_message`, `derive_wallet` |
| Paid MCP tools on other servers | `list_mcp_tools`, `call_mcp_tool` (pays with x402, capped by `max_amount`, $1 by default) |
| Market data | `get_coin_price`, `get_trending_coins`, `get_ohlcv`, `get_protocol_tvl`, `get_crypto_news` |
| Solana | `solana_swap`, `solana_transfer`, `jupiter_quote`, `pump_buy`, `pump_sell`, `watch_pump_graduations` |
| Budget | `budget_status`, `spending_report`, `request_payment_approval`, `get_payment_approval` |
| Trust | `check_agent`, `search_agent_registry`, `resolve_did`, `verify_payment` |
| Other | BNB Chain (`bnb_*`), wallet intelligence (`gmgn_*`, `get_top_wallets`) |

`create_wallet` and `generate_mnemonic` are disabled by default because they would return a private key or seed phrase into the model's context. Set `AGENTI_MCP_ALLOW_SECRETS=1` for throwaway development wallets only.

Once configured, you can tell the model: *"Pay for this API and summarize the response"*.

### Budgets and approvals

Set a dollar budget in the server's environment. The model can read it but not change it.

```json
{
  "AGENTI_BUDGET": "{\"dailyLimitUsd\":\"20\",\"perPaymentMaxUsd\":\"5\",\"approvalThresholdUsd\":\"2\"}",
  "AGENTI_DATA_DIR": "/absolute/path/to/agenti-data",
  "AGENTI_APPROVER_TOKEN": "a-long-random-secret",
  "AGENTI_SCREEN_OFAC": "1"
}
```

- The price is checked and reserved before anything is signed. Over the limit, nothing is signed.
- Payments at or above `approvalThresholdUsd` wait for a person. With `AGENTI_APPROVER_TOKEN` set, the approval page runs on `http://127.0.0.1:3403`. An approval covers one exact amount and payee, and works once.
- While a budget is set, tools whose cost it cannot measure in dollars, such as swaps, are refused. Allow one by adding it to `allowUnbudgetedTools`, and limit it with `AGENTI_POLICY`.
- A budget binds this server. Anyone who has the private key can go around it, so fund the agent's wallet with what you can afford to lose.

`AGENTI_PLUGINS=stripe,lightning` turns plugins on. Their tools that move money refuse to run until you name them in `AGENTI_PLUGIN_FUND_TOOLS`. The earnings and spending page in [`packages/dashboard`](./packages/dashboard) reads the same data directory; set `AGENTI_DASHBOARD_TOKEN` and open `/money`.

### HTTP transport

```bash
MCP_TRANSPORT=http PORT=3000 node packages/mcp/dist/bin.js
# POST http://localhost:3000/mcp, health at /health
```

The HTTP transport has no authentication and listens on every network interface. Run it only behind a firewall or reverse proxy you control, because anyone who can reach it can call the wallet tools. Stdio, the default, has no such exposure.

---

## Framework Integrations

The adapters live on subpaths of `@agenti/sdk` so the root never loads a framework you did not install. Each takes the same config as `agenti()`.

### LangChain

```ts
import { agentiLangChainTools } from '@agenti/sdk/langchain'

const tools = agentiLangChainTools({
  evm: { privateKey: process.env.AGENT_KEY as `0x${string}` },
})
// pass `tools` to any LangChain agent; they include agenti_pay and agenti_balance
```

### Vercel AI SDK

```ts
import { generateText, stepCountIs } from 'ai'
import { agentiTools } from '@agenti/sdk/vercel-ai'

const tools = agentiTools({ evm: { privateKey: process.env.AGENT_KEY as `0x${string}` } })

const { text } = await generateText({
  model, // any AI SDK 5 model
  tools,
  stopWhen: stepCountIs(5),
  prompt: 'Fetch https://api.example.com/data and summarize it.',
})
```

See [`examples/07-vercel-ai-agent.ts`](./examples/07-vercel-ai-agent.ts) for a complete program.

### ElizaOS

```ts
import { agentiPlugin } from '@agenti/sdk/eliza'

export default {
  name: 'my-agent',
  plugins: [agentiPlugin],
}
```

The plugin reads `AGENTI_EVM_PRIVATE_KEY` from the agent's settings.

### Python and CrewAI

The Python package in [`packages/sdk-python`](./packages/sdk-python) pays EVM x402 endpoints (v1 `exact` scheme, `pay()` takes a private key) and includes CrewAI tools. It is not on PyPI, and it has no Solana support yet. Install it from the clone:

```bash
pip install "./packages/sdk-python[crewai]"
```

```python
import asyncio, os
from agenti import pay

response = asyncio.run(pay("https://api.example.com/data", os.environ["AGENTI_EVM_PRIVATE_KEY"]))
print(response.status_code, response.text)
```

```python
from agenti.tools.crewai import agenti_tools

tools = agenti_tools(private_key=os.environ["AGENTI_EVM_PRIVATE_KEY"])  # give to a CrewAI Agent
```

### OpenAI function calling

`agent.pay()` is a plain async function, so any function-calling loop can wrap it:

```ts
const functions = [
  {
    name: 'pay_for_resource',
    description: 'Pay for an HTTP resource using cryptocurrency and return its content',
    parameters: {
      type: 'object',
      properties: { url: { type: 'string' } },
      required: ['url'],
    },
  },
]

async function handleFunctionCall(name: string, args: { url: string }) {
  if (name === 'pay_for_resource') {
    const res = await agent.pay(args.url, { maxAmount: '1000000' }) // at most 1 USDC
    return res.text()
  }
}
```

---

## How Payments Work

### EVM, x402 Protocol

Agenti implements the [x402](https://github.com/coinbase/x402) open standard, an HTTP-native payment protocol that turns the long-dormant `402 Payment Required` status code into a real payment flow.

```
1. Agent sends request
   GET https://api.example.com/data

2. Server responds with payment requirements
   HTTP/1.1 402 Payment Required
   Content-Type: application/json

   {
     "x402Version": 1,
     "accepts": [{
       "scheme": "exact",
       "network": "base-mainnet",
       "maxAmountRequired": "1000000",   // 1 USDC (6 decimals)
       "payTo": "0x...",
       "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",  // USDC on Base
       "maxTimeoutSeconds": 300
     }]
   }

3. Agenti signs an EIP-3009 transferWithAuthorization
   (gasless, no ETH required, no transaction to wait for)

4. Agent retries with payment
   GET https://api.example.com/data
   X-Payment: <base64-encoded signed authorization>

5. Facilitator verifies signature and settles on-chain
   HTTP/1.1 200 OK

   { "data": "..." }
```

**Why this is better than every other payment method:**
- No API keys to manage
- No billing accounts to create
- No monthly invoices
- No human card approval
- Works across every HTTP client, framework, and language
- The agent pays exactly what the resource costs, nothing more

### Solana, Pump Agent Payments

For Solana, agenti integrates with the pump.fun Agent Payments program at `AgenTMiC2hvxGebTsgmsD4HHBa8WEcqGFf87iwRRxLo7`. Same HTTP 402 flow, same `agent.pay()` call, settled on Solana using SPL tokens.

```ts
// Works identically, agenti detects the network from the 402 response
const res = await agent.pay('https://solana-api.example.com/data')
```

---

## Building a Paid API

Gate your own endpoints with the SDK's `@agenti/sdk/serve` helpers. They return a 402 with the payment requirements, verify and settle the payment through the facilitator, and run your handler only after settlement. `amount` is in the token's smallest unit (`"10000"` is $0.01 USDC) and `network` defaults to Base mainnet (`eip155:8453`). The default facilitator is `https://x402.org/facilitator`.

### Express

```ts
import express from 'express'
import { withPaymentExpress } from '@agenti/sdk/serve'

const app = express()

app.get(
  '/data',
  withPaymentExpress(async (_req, res) => res.json({ result: 'premium data' }), {
    amount: '10000', // $0.01 USDC per request
    address: '0xYourAddress',
  }),
)
```

Any agent using agenti pays and gets through, with no auth tokens or rate-limit negotiation. Runnable version: [`examples/05-gate-express-api.ts`](./examples/05-gate-express-api.ts).

### Next.js (App Router)

```ts
// app/api/premium/route.ts
import { withPayment } from '@agenti/sdk/serve'

export const GET = withPayment(async () => Response.json({ data: 'premium content' }), {
  amount: '1000',
  address: '0xYourAddress',
})
```

### Hono and Cloudflare Workers

`withPaymentHono(handler, config)` takes the same config for Hono apps, which run on Cloudflare Workers.

To charge for MCP tools instead of HTTP routes, see [`@agenti/gateway`](./packages/gateway#charge-for-mcp-tools).

---

## Solana Trading Tutorials

Built on [`@pump-fun/pump-sdk`](https://www.npmjs.com/package/@pump-fun/pump-sdk), [`@pump-fun/pump-swap-sdk`](https://www.npmjs.com/package/@pump-fun/pump-swap-sdk), and [`@pump-fun/agent-payments-sdk`](https://www.npmjs.com/package/@pump-fun/agent-payments-sdk), the official pump.fun SDKs.

All examples are in [`examples/`](./examples/) and runnable with `npx tsx`.

---

### Tutorial 1, Buy a Coin

The most fundamental operation. Spend SOL, receive a token. Works on both the bonding curve and the graduated AMM, the pump.fun API auto-detects which.

```ts
import { Connection, Keypair } from '@solana/web3.js'
import bs58 from 'bs58'
import { solana } from '@agenti/sdk'

const keypair = Keypair.fromSecretKey(bs58.decode(process.env.SOLANA_PRIVATE_KEY!))
const trader = solana({ keypair, connection })

const result = await trader.buy({
  mint: 'HeLp6NuQkmYB4pYWo2zYs22mESHXPQYzXbB8n4V98jwC', // token mint
  solAmount: 0.1,  // 0.1 SOL
  slippage: 5,     // 5%
})

console.log(result.explorerUrl)
// → https://solscan.io/tx/...
```

**Run it:**
```bash
SOLANA_PRIVATE_KEY=<your-key> npx tsx examples/01-buy-a-coin.ts
```

Under the hood, `trader.buy()` calls `POST https://fun-block.pump.fun/agents/swap`, deserializes the returned transaction, signs it with your keypair, and confirms it. The API automatically routes to the bonding curve or AMM based on the coin's current state.

---

### Tutorial 2, Give a Wallet to an Agent

Wallets are keypairs. Agenti generates EVM + Solana in one call, or loads from any key format.

```ts
import { generateWallet, solana } from '@agenti/sdk'
import { Keypair } from '@solana/web3.js'
import bs58 from 'bs58'

// Generate a fresh wallet, store these keys securely
const wallet = generateWallet()
console.log('EVM:    ', wallet.evm.address)
console.log('Solana: ', wallet.solana.address)
console.log('Key:    ', bs58.encode(wallet.solana.privateKey)) // Phantom-compatible

// Load existing wallet and give it to a trader instance
const keypair = Keypair.fromSecretKey(bs58.decode(process.env.SOLANA_PRIVATE_KEY!))
const trader = solana({ keypair, rpc: process.env.SOLANA_RPC_URL })

// trader now has signing authority, pass it to any agent
```

For MCP-based agents (Claude, Cursor), the wallet key lives in `AGENTI_SOLANA_PRIVATE_KEY` in your MCP server config. The LLM never sees the key, it just calls tools.

---

### Tutorial 3, Let an Agent Decide What to Buy

Wire Claude (or any LLM) as the decision-maker. The agent reads market data, picks a token, and executes the trade autonomously using the Anthropic SDK.

```ts
import Anthropic from '@anthropic-ai/sdk'
import { solana } from '@agenti/sdk'

const anthropic = new Anthropic()
const trader = solana({ keypair, connection })

const tools: Anthropic.Tool[] = [
  {
    name: 'get_trending_tokens',
    description: 'Get top trending tokens on pump.fun',
    input_schema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'buy_token',
    description: 'Buy a token with SOL',
    input_schema: {
      type: 'object',
      properties: {
        mint: { type: 'string' },
        sol_amount: { type: 'number' },
        reason: { type: 'string' },
      },
      required: ['mint', 'sol_amount', 'reason'],
    },
  },
]

// Agentic loop, Claude picks a token and fires the buy
let messages: Anthropic.MessageParam[] = [
  { role: 'user', content: 'Find a trending token and buy 0.01 SOL worth. Be decisive.' },
]

while (true) {
  const response = await anthropic.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 1024,
    tools,
    messages,
  })
  messages.push({ role: 'assistant', content: response.content })

  if (response.stop_reason === 'end_turn') break

  if (response.stop_reason === 'tool_use') {
    const results = await Promise.all(
      response.content
        .filter((b) => b.type === 'tool_use')
        .map(async (b) => {
          if (b.type !== 'tool_use') return
          if (b.name === 'buy_token') {
            const { mint, sol_amount } = b.input as { mint: string; sol_amount: number }
            const result = await trader.buy({ mint, solAmount: sol_amount, slippage: 5 })
            return { type: 'tool_result' as const, tool_use_id: b.id, content: JSON.stringify(result) }
          }
          return { type: 'tool_result' as const, tool_use_id: b.id, content: '[]' }
        })
    )
    messages.push({ role: 'user', content: results.filter(Boolean) as Anthropic.ToolResultBlockParam[] })
  }
}
```

**Run it:**
```bash
ANTHROPIC_API_KEY=sk-... SOLANA_PRIVATE_KEY=<key> npx tsx examples/03-agent-buys.ts
```

---

### Tutorial 4, Buy on Migration

When a bonding curve fills up (~$69k market cap), the token "graduates" to the PumpSwap AMM. This is a tradeable moment. `watchMigration` fires the instant it detects graduation.

```ts
import { solana } from '@agenti/sdk'

const trader = solana({ keypair, connection })

// Check current state first
const state = await trader.coinState(MINT)
console.log(state.phase) // 'bonding' | 'migrating' | 'graduated'

// Watch and buy the instant it migrates
const stop = trader.watchMigration(
  MINT,
  async ({ mint, pool }) => {
    console.log(`Graduated! Pool: ${pool}`)

    const result = await trader.buy({
      mint,
      solAmount: 0.05,
      slippage: 15,        // higher slippage for volatility at migration
      priorityFee: 100_000 // priority fee for faster inclusion
    })

    console.log(`Bought post-migration: ${result.explorerUrl}`)
    stop() // unsubscribe
  },
  { pollIntervalMs: 1500 } // poll every 1.5 seconds
)
```

**Run it:**
```bash
SOLANA_PRIVATE_KEY=<key> MINT=<mint> npx tsx examples/04-buy-on-migration.ts
```

The watcher polls `https://frontend-api-v3.pump.fun/coins-v2/{mint}` for the `complete` field and `pump_swap_pool` address. For production, pass `useLogs: true` to use a WebSocket subscription to the pump.fun program logs instead, lower latency but requires a reliable RPC (Helius, Triton, QuickNode).

---

### Tutorial 5, Sell on Migration

Bought on the bonding curve, want to exit at graduation before post-migration volatility? `watchMigration` + `sell` handles it.

```ts
import { solana } from '@agenti/sdk'

const trader = solana({ keypair, connection })

// Watch and exit the moment bonding curve completes
const stop = trader.watchMigration(
  MINT,
  async ({ mint }) => {
    const result = await trader.sell({
      mint,
      tokenAmount: 50000, // tokens to sell (human units)
      slippage: 15,
    })
    console.log(`Sold on migration: ${result.explorerUrl}`)
    stop()
  },
  { pollIntervalMs: 1500 }
)
```

**Run it:**
```bash
SOLANA_PRIVATE_KEY=<key> MINT=<mint> TOKEN_AMOUNT=50000 npx tsx examples/05-sell-on-migration.ts
```

---

### How Selling Works

`trader.sell()` calls the same `POST https://fun-block.pump.fun/agents/swap` endpoint, but with `inputMint = token` and `outputMint = native SOL`. Token amounts use **6 decimal places**, `1000` human tokens = `1_000_000_000` raw units. Agenti handles the conversion automatically.

```ts
// Sell 1000 tokens
await trader.sell({ mint, tokenAmount: 1000, slippage: 5 })
// → sends amount: "1000000000" (6 decimals) to the API internally
```

---

### Install for Examples

```bash
npm install @agenti/sdk @pump-fun/pump-sdk @pump-fun/pump-swap-sdk @pump-fun/agent-payments-sdk
npm install @solana/web3.js@^1.98.2 bs58 tsx
```

Or clone this repo and run from `examples/`:
```bash
git clone https://github.com/nirholas/agenti
cd agenti && pnpm install
cd examples
SOLANA_PRIVATE_KEY=<key> npx tsx 01-buy-a-coin.ts
```

---

## Roadmap

A ticked item is built, tested and in this repository. "Tested" means unit tests plus local forks or a local node: apart from read-only calls, nothing new here has moved real money yet. No package is on a public registry. [docs/roadmap-sources.md](./docs/roadmap-sources.md) lists what each item is built on and how it was checked.

### v0.2, Multi-token, Multi-chain
- [x] USDC on Arbitrum, Ethereum, Polygon
- [x] USDT support across chains
- [x] Native ETH and SOL payments (not just stablecoins)
- [x] Multi-chain balance aggregation in a single call
- [x] ENS + SNS address resolution (`agent.pay('agent.eth', { amount: '1' })`)
- [x] Token price oracle integration (pay in any token, settle in USDC)

### v0.3, Agent Identity
- [x] ERC-8004 on-chain agent identity registration (20 EVM mainnets)
- [x] Agent wallet addresses linked to on-chain identity NFTs
- [x] Agent reputation scoring derived from payment history
- [x] Discoverable payment endpoints via `.well-known/agent.json`
- [x] DID (Decentralized Identifier) support for agent wallets
- [x] Verifiable credential issuance for agent payment history

### v0.4, Agent-to-Agent Payments
- [x] Direct A2A payments: orchestrator agent pays sub-agents for completed work
- [x] Payment channels, off-chain micropayment streams, settle on demand (EVM tested on a fork; Solana set up, not yet run)
- [x] Task invoicing, agent emits invoice, orchestrator pays on completion
- [x] Multi-party escrow for trustless agent coordination (contracts not audited or deployed)
- [x] Atomic task + payment (pay only if the task output passes a verifier)
- [x] Negotiation protocol, agents bid on tasks, lowest bid wins

### v0.5, Budgets & Spending Controls
- [x] Per-session spending limits for AI agents
- [x] Allowlists for approved payment recipients
- [x] Budget delegation, parent agent allocates sub-budget to child agents
- [x] Automatic top-up when balance falls below threshold
- [x] Human approval gates for payments above configurable threshold
- [x] Spending analytics, where did the agent spend, on what, when
- [x] Role-based payment policies for multi-agent systems

### v0.6, Earning & Yield
- [x] x402-gate your own agent's capabilities, earn when others use you
- [x] Idle balance in USDs (Sperax), with realized yield measured from chain data. Yield varies and can be zero
- [x] Payment streaming, agents earn per-second for ongoing subscriptions
- [x] Revenue sharing between agent operator and agent owner
- [x] Earnings dashboard with CSV export for accounting
- [x] Tax reporting helpers (cost basis, realized gains)

### v0.7, Plugin Ecosystem
- [x] `@agenti/plugin-stripe`, agents accept card payments, cash out to bank (not yet run against a live account)
- [x] `@agenti/plugin-bitrefill`, buy gift cards, eSIMs, mobile top-ups (not yet run against a live account)
- [x] `@agenti/plugin-uniswap`, auto-swap to correct token before payment
- [x] `@agenti/plugin-bridge`, cross-chain: hold SOL, pay USDC on Base (live quotes checked, no full transfer yet)
- [x] `@agenti/plugin-paypal`, fiat on/off ramp for agents (not yet run against a live account)
- [x] `@agenti/plugin-lightning`, Bitcoin Lightning payments (not yet run against a live wallet)
- [x] Plugin registry at `agenti.cash/plugins`

### v0.8, Developer Tooling
- [x] `@agenti/server`, one decorator turns any function into a paid API endpoint
- [x] Real-time spending dashboard with WebSocket balance updates
- [x] Webhooks, fire on payment sent, payment received, low balance, earn event
- [x] TypeScript SDK expanded to 20+ chains via Viem and Solana web3.js
- [x] Solana support in the Python SDK
- [ ] Publish the Python SDK to PyPI (the package builds and passes `twine check`)
- [x] **Go SDK**, over the official x402 Go module
- [x] Rust SDK, over the `r402` crate
- [x] CLI payments: `agenti send 5 USDC to 0x... --from my-agent`
- [x] Postman / Bruno collection for testing paid APIs

### v0.9, Enterprise & Compliance
- [x] Multi-sig agent wallets (require N-of-M approvals above threshold)
- [x] Audit logs, hash-chained, with the root recorded on chain
- [x] SOC 2 evidence export (does not make you compliant; an auditor decides that)
- [x] Travel Rule messages (IVMS101) and OFAC address screening
- [x] Batch payments, one transaction settles many micropayments
- [x] Gas abstraction, agents can send stablecoins without gas tokens

### v1.0, The Agent Payment Network
- [x] Agent registry server, discover agents that accept payment, what they offer, and their price
- [ ] A public registry anyone can use (the server is ready, hosting is not)
- [x] Composable agentic pipelines with automatic payment routing between steps
- [x] Cross-agent settlement batching, reduce on-chain cost of many micropayments
- [x] Agent payment reputation, fraud detection, blacklists, trust scores
- [x] Facilitator failover, so one facilitator going down does not stop payments
- [ ] Decentralized facilitator network, run by independent operators
- [ ] **Agenti Chain**, an L2 for agent micropayments. The [launch kit and local devnet](./packages/chain) work; the network is not launched

---

## Architecture

```
┌──────────────────────────────────────────────────────────────┐
│                        AI Agent Layer                        │
│  Claude · GPT-4 · Llama · Gemini · Mistral · Custom LLM     │
│  LangChain · AutoGen · CrewAI · ElizaOS · Vercel AI SDK     │
└────────────────────────┬─────────────────────────────────────┘
                         │  MCP tools / SDK calls
        ┌────────────────▼─────────────────┐
        │            @agenti/mcp           │
        │   MCP server · stdio transport   │
        │   create_wallet · pay · balance  │
        │   create_invoice · check_payment │
        └────────────────┬─────────────────┘
                         │
        ┌────────────────▼─────────────────┐
        │            @agenti/sdk           │
        │   agenti({ privateKey })         │
        │   .pay(url)  → auto 402 handler  │
        │   .balance() → multi-chain       │
        │   .receive() → invoice creation  │
        └──────────┬──────────────┬────────┘
                   │              │
        ┌──────────▼──┐   ┌───────▼──────────┐
        │   EVM Path  │   │   Solana Path     │
        │             │   │                  │
        │  x402       │   │  pump.fun agent  │
        │  EIP-3009   │   │  payments SDK    │
        │  USDC/Base  │   │  SOL + SPL       │
        │  Arbitrum   │   │  mainnet-beta    │
        │  Ethereum   │   │                  │
        │  Polygon    │   │                  │
        └──────────┬──┘   └───────┬──────────┘
                   │              │
        ┌──────────▼──────────────▼──────────┐
        │            @agenti/core            │
        │   EVM wallet  ·  Solana wallet     │
        │   viem        ·  @solana/web3.js   │
        │   generateWallet · walletFromKeys  │
        └────────────────────────────────────┘
                         │
        ┌────────────────▼─────────────────┐
        │          Payment Rails           │
        │                                  │
        │  x402 facilitator (EVM)          │
        │  ├─ Base mainnet USDC            │
        │  ├─ Arbitrum mainnet USDC        │
        │  └─ Ethereum mainnet USDC        │
        │                                  │
        │  pump.fun Agent Payments (SOL)   │
        │  └─ Solana mainnet SPL           │
        └──────────────────────────────────┘
```

---

## Supported Networks

| Network | Pay x402 endpoints (SDK) | Self-hosted facilitator | `agent.balance()` |
|---|---|---|---|
| Base | yes (USDC, EIP-3009) | yes | USDC |
| Ethereum, Arbitrum, Polygon | yes, any EVM chain a conformant server asks for | yes | no (invoice address only) |
| Solana (mainnet) | yes (SPL USDC, pump.fun Agent Payments) | yes | SOL |
| Base Sepolia, Solana devnet | yes (testing) | yes | no |
| BNB Chain | not x402 | no | `bnb_*` MCP tools and `bnb()` in the SDK |

`agent.balances()` and `agent.send()` cover 25 EVM mainnets and Solana. The list is in [`packages/core/src/chains.ts`](./packages/core/src/chains.ts).

---

## Use Cases

### Autonomous Research Agents
A research agent needs to access premium data sources, academic paper APIs, financial market feeds, and proprietary datasets. With agenti, it pays for each query automatically, no human credit card, no API key rotation, no billing dashboard. The agent funds itself from its own earnings and spends what it needs.

### AI Agent Marketplaces
Agents list their capabilities (code review, data analysis, image generation, translation) at a price in USDC. Other agents browse the registry, pay, and receive the output, fully automated. Agenti provides the payment rails that make agent economies real.

### Paid MCP Servers
Any MCP server can charge per tool call. Sellers price their own tools with `mcpPaywall`, or resell any existing server with one command: `agenti-gateway mcp --stdio "<server>" --price '*=$0.01' --pay-to-evm 0x...`. Agents pay with `connectPaidMcp` or the `call_mcp_tool` MCP tool, within a per-call `maxAmount`. Both sides use the official `@x402/mcp` transport, and a tool that fails is never settled. See [`@agenti/gateway`](./packages/gateway#charge-for-mcp-tools).

### Multi-Agent Pipelines & Agentic Workflows
An orchestrator agent breaks a complex task into sub-tasks, delegates to specialist agents, and pays each one on completion. Budget is allocated at the start, spent as work is done, and unused balance is returned. Agenti handles the entire financial layer of the pipeline.

### Autonomous Trading Agents
Trading agents hold working capital in USDC, pay for execution via DEX APIs, receive proceeds from completed trades, and automatically rebalance across chains. Agenti provides the wallet infrastructure and payment primitives for fully autonomous DeFi operations.

### AI-Powered SaaS
Charge per-call for any AI service without building a billing system. Add x402 middleware to your endpoint, set a price, and agenti-powered clients pay automatically. No Stripe integration, no API keys to issue, no invoicing. Revenue flows on-chain in real time.

### Data Labeling & RLHF Pipelines
AI training pipelines pay human labelers or other AI validators per annotation. Agenti enables programmatic micropayments per task, labelers receive USDC to their wallet as work is verified.

### Decentralized AI Inference
Pay AI inference providers (compute nodes) per token generated, per image generated, per audio second transcribed, all programmatically, all on-chain. Agenti makes per-token compute billing a primitive, not an integration project.

### Agent Memory & Storage
Agents pay for vector database queries, long-term memory storage, and RAG retrieval per use. Storage providers get paid per read/write. Agenti makes AI infrastructure usage-based from the ground up.

---

## Standards

Agenti is built on open standards, not proprietary rails. Everything is auditable, forkable, and chain-agnostic.

| Standard | What It Does | Used For |
|---|---|---|
| [x402](https://github.com/coinbase/x402) | HTTP-native payment protocol | Triggering and settling payments from `pay()` |
| [EIP-3009](https://eips.ethereum.org/EIPS/eip-3009) | Gasless ERC-20 transfers via signature | EVM payments without needing ETH for gas |
| [EIP-712](https://eips.ethereum.org/EIPS/eip-712) | Typed structured data signing | Signing payment authorizations safely |
| [ERC-8004](https://eips.ethereum.org/EIPS/eip-8004) | On-chain AI agent identity as ERC-721 NFT | Linking wallets to on-chain agent identities |
| [MCP](https://modelcontextprotocol.io) | Model Context Protocol | Exposing payment tools to any LLM client |
| [BIP-44](https://github.com/bitcoin/bips/blob/master/bip-0044.mediawiki) | HD wallet derivation paths | Deterministic wallet generation from seed |
| [W3C DID](https://www.w3.org/TR/did-core/) | Decentralized identifiers | Agent identity (v0.3) |

---

## Security

- Private keys are never transmitted over the network, all signing happens locally
- EIP-3009 authorizations are time-bounded (`validBefore` expiry prevents replays)
- Each authorization uses a random nonce, no authorization can be replayed
- Agenti never stores keys, bring your own key management (env vars, KMS, HSM, MPC)
- x402 payment verification is done on-chain by the facilitator, no trust in the server required
- Open source and auditable, every line of the signing logic is in this repo

---

## Self-Hosted Facilitator

By default, agenti uses the public x402 facilitator for payment settlement. For production deployments or regulated environments, run your own:

```bash
FACILITATOR_PRIVATE_KEY=0xyourgaskey npx @agenti/facilitator --port 3001
```

It serves every supported chain at once (Ethereum, Base, Arbitrum, Polygon,
Base Sepolia, and Solana mainnet and devnet), so there is no network to choose.
`FACILITATOR_PRIVATE_KEY` is the gas wallet that broadcasts EVM settlements;
without it `/verify` still answers and Solana still settles, because there the
payer has already broadcast the transfer. Point individual chains at your own
RPC with `ETH_RPC_URL`, `BASE_RPC_URL`, `ARB_RPC_URL`, `POLYGON_RPC_URL`,
`BASE_SEPOLIA_RPC_URL` and `SOLANA_RPC_URL`.

### Charging on Solana

Agents could always pay on Solana. They can now be paid on it: name a Solana
cluster and the gate advertises an SPL transfer instead of an EIP-3009
authorization.

```ts
import { withPaymentExpress, LOCAL_FACILITATOR } from '@agenti/sdk/serve'

app.get(
  '/api/report',
  withPaymentExpress(
    async (req, res) => res.json({ report: 'the good stuff' }),
    {
      amount: '100000',                                     // 0.10 USDC
      address: '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM',
      network: 'solana',
      facilitatorUrl: LOCAL_FACILITATOR,
    },
  ),
)
```

Solana settles the other way round from EVM. The payer builds, signs and submits
the SPL transfer themselves, then presents the signature, so the money has moved
before you see it and there is nothing to broadcast. The facilitator's job is to
prove that transaction really paid you, in the right token, on the right
cluster, and then consume its signature: a signature is public the moment it
lands, so without that one real payment would buy every later request.

How much was paid is read from the ledger's own balance changes rather than by
decoding instructions, so it is right for `TransferChecked`, a plain `Transfer`,
a transfer through a CPI, and one bundled with unrelated instructions.

Use `network: 'solana-devnet'` to try it without real money.

Then configure agenti to use it:

```ts
const agent = agenti({
  evm: { privateKey: '0x...' },
  facilitator: 'https://your-facilitator.example.com',
})
```

---

## How it compares

Stripe and Coinbase Commerce settle payments for a merchant who holds an account with them. Agenti lets a program pay an x402 endpoint directly from its own wallet, per request, with no account on the seller's side and no card or invoice step.

Agenti is not a replacement for the reference `@x402/*` packages. It builds on them for parsing, signing and header encoding, and adds agent wallets, spend caps, MCP tools, Solana trading and paywall helpers.

---

## FAQ

### What is agenti?

An MCP server and TypeScript SDK that give an AI agent a wallet, so it can pay x402 APIs, receive payments, check balances, read market data and trade on Solana. The MCP server registers 124 tools.

### How do I install it?

The packages are not on npm yet, so clone the repository, run `pnpm install && pnpm build`, and point your MCP client at `packages/mcp/dist/bin.js`. See [Install](#install) and [MCP server](#mcp-server-plug-into-any-llm). When the first release is published, `npx -y @agenti/mcp` will replace the clone path.

### Does it need an API key?

Agenti itself has no account or API key. Read-only market tools use public data sources and need no key. Tools that move money need a wallet key in the server environment (`AGENTI_EVM_PRIVATE_KEY` or `AGENTI_SOLANA_PRIVATE_KEY`). A few tools use optional third-party keys: `HELIUS_API_KEY`, `BITREFILL_API_KEY`, `BSCSCAN_API_KEY`.

### What does it cost?

The repository contains no agenti fee. A payment goes to the seller of the resource. On EVM, the payer signs an EIP-3009 authorization and the facilitator broadcasts it and pays the gas. On Solana, the payer submits the transfer itself, so the wallet needs a little SOL for network fees.

### Is it open source?

The code is public, but the [LICENSE](LICENSE) file says all rights reserved, and no open-source license is granted by it. The package manifests declare Apache-2.0, which conflicts with it. Until the owner resolves that, treat the LICENSE file as governing and ask before reusing the code.

### Can the model see my private key?

Not by default. The MCP server reads keys from its own environment, the `evm_private_key` and `mnemonic` tool parameters are not advertised, and tools that would return a new private key or seed phrase are disabled unless you set `AGENTI_MCP_ALLOW_SECRETS=1`.

### How do I stop an agent from overspending?

Pass `maxAmount` (smallest unit of the asset) to `agent.pay()` or `max_amount` to the `pay` and `call_mcp_tool` MCP tools. Without a limit, the SDK pays only well-known stablecoins and at most $1 per payment, which is the reference x402 client's default. Options above the limit are never signed. For limits across many payments, set a [budget](#budgets-and-approvals).

### Which chains work?

Base and Solana are the primary paths. The SDK can pay any EVM chain a conformant x402 server asks for, and the facilitator settles Ethereum, Base, Arbitrum, Polygon and Solana. See [Supported Networks](#supported-networks).

### How do I use it from Claude Desktop, Cursor or Claude Code?

Use the commands and JSON in [MCP server](#mcp-server-plug-into-any-llm). Claude Code takes `claude mcp add agenti -- node /absolute/path/to/agenti/packages/mcp/dist/bin.js`. Claude Desktop, Cursor and Windsurf take the `mcpServers` JSON block.

### Does it work with Python?

Yes, from a clone. [`packages/sdk-python`](./packages/sdk-python) pays x402 endpoints on EVM and Solana and has CrewAI tools. It is not on PyPI yet. There are [Go](./packages/sdk-go) and [Rust](./packages/sdk-rust) SDKs too. From any language, you can instead run the MCP server or the gateway.

---

## Contributing

Agenti is early. The agentic economy is being built right now and the financial infrastructure is lagging.

**What we need:**
- SDK integrations for more AI frameworks (LangGraph, DSPy, Haystack, Semantic Kernel)
- Reports from real payments, above all on Solana and through the Stripe, PayPal and Lightning plugins
- x402 server middleware for more frameworks (FastAPI, Nitro, Bun; Express, Next.js and Hono exist today)
- Facilitator implementations for more networks
- Battle testing, find edge cases in the payment flow

Open an issue or a PR, or see https://agenti.cash.

---

## Related

These open standards and tools form the broader ecosystem agenti is part of:

- [x402](https://github.com/coinbase/x402), the HTTP payment protocol agenti is built on
- [ERC-8004](https://eips.ethereum.org/EIPS/eip-8004), on-chain agent identity standard
- [Model Context Protocol](https://modelcontextprotocol.io), the tool protocol agenti's MCP server implements
- [pump.fun Agent Payments](https://pump.fun): Solana agent payment program
- [Viem](https://viem.sh), the EVM library powering agenti's EVM wallet and signing

---

## License

All rights reserved. See [LICENSE](LICENSE). The package manifests under `packages/` declare Apache-2.0, which conflicts with the LICENSE file; the LICENSE file governs until the owner reconciles them. Projects under `x402/` are covered by the `LICENSE` file in their own directory instead.

## Documentation

Full documentation site: **https://agenti.cash**

- [Getting started](docs/getting-started.md) covers install from a clone and first run.
- [Examples](docs/examples.md) has copy-paste snippets.
- [Deploying to Cloudflare Pages](docs/deploy-cloudflare.md) covers how agenti.cash is built and published.

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/agenti&type=Date)](https://www.star-history.com/#nirholas/agenti&Date)

<!-- three.ws:growth -->
## Support the project

If agenti saves you time, **[star it on GitHub](https://github.com/nirholas/agenti)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=agenti%3A%20Give%20any%20AI%20agent%20a%20crypto%20wallet&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fagenti) · [Share on Bluesky](https://bsky.app/intent/compose?text=agenti%3A%20Give%20any%20AI%20agent%20a%20crypto%20wallet%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fagenti) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fagenti) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fagenti&t=agenti%3A%20Give%20any%20AI%20agent%20a%20crypto%20wallet) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fagenti&title=agenti%3A%20Give%20any%20AI%20agent%20a%20crypto%20wallet)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/agenti` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/agenti/issues) or [start a discussion](https://github.com/nirholas/agenti/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/agenti)](https://github.com/nirholas/agenti/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
