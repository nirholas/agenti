# @agenti/mcp

An MCP server that gives Claude, or any MCP client, a crypto wallet. 124 tools
covering payments, balances, market data, Solana trading, and pump.fun.

## Install

Point your MCP client at the binary. For Claude Code:

```bash
claude mcp add agenti -- npx -y @agenti/mcp
```

Or configure it directly:

```json
{
  "mcpServers": {
    "agenti": {
      "command": "npx",
      "args": ["-y", "@agenti/mcp"],
      "env": {
        "AGENTI_EVM_PRIVATE_KEY": "0x...",
        "AGENTI_SOLANA_PRIVATE_KEY": "..."
      }
    }
  }
}
```

Both keys are optional. Read-only tools (prices, TVL, news, token data) work
with no wallet at all; anything that moves money needs the matching key.

## HTTP transport

```bash
MCP_TRANSPORT=http PORT=3000 npx @agenti/mcp
# POST http://localhost:3000/mcp, health at /health
```

Stdio is the default.

## Secrets

Tool arguments and results land in the model's context and in client logs, so keys never travel that way by default:

- Signing keys come from the server environment (`AGENTI_EVM_PRIVATE_KEY`, `AGENTI_SOLANA_PRIVATE_KEY`, `AGENTI_MNEMONIC`). The `evm_private_key` and `mnemonic` tool parameters are not advertised, and a value passed anyway is rejected.
- `derive_wallet` returns addresses only. `create_wallet` and `generate_mnemonic`, which would return a new private key or seed phrase, are disabled.
- For a throwaway development wallet, set `AGENTI_MCP_ALLOW_SECRETS=1` to restore the key and mnemonic parameters and the secret-returning outputs.

## Tools

**Wallet and payments**: `create_wallet`, `get_balance`, `pay`, `create_invoice`,
`check_payment`, `verify_payment_receipt`, `get_payment_history`,
`get_vault_balances`, `generate_mnemonic`, `derive_wallet`, `sign_message`.

**Market data**: `get_coin_price`, `get_trending_coins`, `get_ohlcv`,
`search_coins`, `get_global_stats`, `get_protocol_tvl`, `get_top_protocols`,
`get_crypto_news`, `get_crypto_news_feed`, `detect_price_anomalies`,
`get_market_volatility`, `get_token_price`, `usd_to_token_amount`.

**Solana**: `solana_swap`, `solana_transfer`, `solana_deploy_token`,
`solana_get_token_data`, `solana_stake`, `solana_get_wallet_address`,
`jupiter_quote`, `jupiter_swap`.

**pump.fun**: `pump_buy`, `pump_sell`, `pump_token_info`,
`watch_pump_launches`, `watch_pump_graduations`, `decode_pump_transaction`.

**Wallet intelligence**: `get_top_wallets`, `get_wallet_trades`,
`check_smart_wallet`, `gmgn_trending_tokens`, `gmgn_token_info`,
`gmgn_new_pairs`, `gmgn_copy_trade`, `extract_trade_ideas`, `route_trade`,
`calculate_pnl`.

**BNB Chain**: `bnb_get_balance`, `bnb_transfer`, `bnb_get_token_price`,
`bnb_get_transactions`, `bnb_swap`.

**Every chain**: `get_all_balances` (25 EVM mainnets and Solana), `resolve_name`
(ENS and SNS), `send` (native coins, USDC, USDT and other tokens).

**Budget**: `budget_status`, `spending_report`, `request_payment_approval`,
`get_payment_approval`. See [Budget and approvals](#budget-and-approvals).

**Whom to pay**: `check_agent`, `search_agent_registry`, `resolve_did`,
`verify_payment`.

**Plugins** (off by default): Stripe, Bitrefill, Uniswap, LI.FI bridge, PayPal and
Lightning. See [Plugins](#plugins).

**Paid MCP tools on other servers**: `list_mcp_tools` shows a remote server's
tools with their x402 prices; `call_mcp_tool` calls one and pays for it when it
answers with an x402 payment request (EVM via `AGENTI_EVM_PRIVATE_KEY`, Solana
via `AGENTI_SOLANA_PRIVATE_KEY`). Pass `max_amount` in the asset's smallest unit
(`"10000"` is $0.01 USDC) to cap what one call may cost; without it the cap is
$1. The result includes the settlement receipt (`transaction`, `network`, `payer`).

## Use it as a library

```ts
import { createServer } from '@agenti/mcp'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'

const server = createServer()
await server.connect(new StdioServerTransport())
```

## Pay for paid MCP tools from code

`connectPaidMcp` wraps the official `@x402/mcp` client with agenti wallets. It
connects over Streamable HTTP (falling back to SSE), signs payments when a tool
asks for one, and refuses anything above `maxAmount`.

```ts
import { connectPaidMcp } from '@agenti/mcp'

const mcp = await connectPaidMcp('https://tools.example/mcp', {
  evm: { address: '0x...', privateKey: process.env.AGENTI_EVM_PRIVATE_KEY },
  maxAmount: '50000', // at most $0.05 USDC per call
})
const result = await mcp.callTool('forecast', { symbol: 'SOL' })
console.log(result.paymentMade, result.paymentResponse?.transaction)
await mcp.close()
```

`withAgentiPayments(client, options)` does the same for a client you connect
yourself, and `onPaymentRequested` lets you approve or refuse each payment. To
sell tools instead, see [`@agenti/gateway`](../gateway#charge-for-mcp-tools).

## Spending safety

Tools in this server can move real funds. Give it a wallet holding only what you
are willing to let an agent spend, and keep approval prompts on in your client
for anything that transfers, swaps, or deploys.

### Budget and approvals

A budget counts US dollars across payments. Set it in the server environment:

| Variable | What it does |
|---|---|
| `AGENTI_BUDGET` | Limits as JSON: `dailyLimitUsd`, `totalLimitUsd`, `sessionLimitUsd`, `perPaymentMaxUsd`, `validFrom`, `validUntil`, `maxAuthorizationSeconds`, `approvalThresholdUsd`, `allowedRecipients`, `allowedMerchants`, `allowedNetworks`, per-recipient and per-host caps, and `allowUnbudgetedTools` |
| `AGENTI_DATA_DIR` | Directory for the spend, approval and activity files. Required with a budget, so a restart does not reset the daily limit |
| `AGENTI_APPROVER_TOKEN` | Your secret for the approval page, at least 16 characters. The page runs on `http://127.0.0.1:3403` (`AGENTI_APPROVAL_PORT`) |
| `AGENTI_SCREEN_OFAC=1` | Refuse addresses on the OFAC sanctions list, and refuse to pay when the list cannot be loaded |

```bash
AGENTI_BUDGET='{"dailyLimitUsd":"20","perPaymentMaxUsd":"5","approvalThresholdUsd":"2"}'
```

`pay` and `send` reserve the exact price before anything is signed. `send` can only
measure USDC and USDT, so it refuses other tokens while a budget is set. A transfer
that fails after it started stays counted, because it may still have gone through.

Every other built-in tool that moves funds is refused while a budget is set, because its cost
in dollars is unknown. To allow one, add it to `allowUnbudgetedTools` and limit it with
the policy below. The model has no tool to approve its own requests.

### Plugins

`AGENTI_PLUGINS=stripe,lightning` loads plugins by name. Bitrefill also loads when
`BITREFILL_API_KEY` is set. Each plugin's README lists the variables it needs. Plugin
tools that move money are refused until you name them:

```bash
AGENTI_PLUGIN_FUND_TOOLS=lightning_pay_invoice
```

Plugin payments have their own limits and do not count against `AGENTI_BUDGET`.

### Pre-trade policy

Set limits in the server environment and every tool that moves funds or signs
(`pay`, `send`, `call_mcp_tool`, `sign_message`, `bnb_transfer`, `bnb_swap`,
`solana_swap`, `solana_transfer`, `solana_deploy_token`, `solana_stake`,
`pump_buy`, `pump_sell`, `gmgn_copy_trade`, `jupiter_swap`) is checked against
them before anything is signed. The model cannot change the policy: it is read
from the server's environment, never from a tool argument.

```bash
AGENTI_POLICY='{
  "allowedTools": ["pump_buy", "pump_sell", "jupiter_swap", "pay"],
  "maxSolPerTrade": 0.25,
  "maxSolPerDay": 2,
  "maxSlippageBps": 300,
  "deniedTokens": ["<mint you never want touched>"],
  "maxPaymentAmount": "1000000"
}'
```

| Rule | Effect |
|---|---|
| `allowedTools` / `deniedTools` | Which fund-moving tools may run at all. |
| `maxSolPerTrade` | Most SOL one action may spend (buys, swaps from SOL or wrapped SOL, SOL transfers, staking). |
| `maxSolPerDay` | Most SOL all approved actions may spend in a rolling 24 hours. |
| `maxSlippageBps` | Highest slippage an action may request (pump.fun percent is converted to bps). |
| `allowedTokens` / `deniedTokens` | Solana mints or EVM contracts that may be bought, sold, swapped or sent. SOL itself is always allowed. Copy trades are checked against the token they would actually trade. |
| `maxTokenAmount` | Per-action cap for a specific token, in human units: `{ "<mint>": 1000 }`. |
| `allowedRecipients` | Transfers may only go to these addresses. |
| `maxPaymentAmount` | Cap for x402 payments in the asset's smallest unit. A larger `max_amount` is refused; when none is given, this cap is applied. |

Other variables: `AGENTI_POLICY_FILE` (read the policy from a JSON file instead),
`AGENTI_POLICY_LEDGER` (a file that keeps the 24-hour SOL spend across restarts;
without it the budget is per server process), and `AGENTI_POLICY_AUDIT_LOG` (a
file that receives one JSON line per decision; the same lines always go to stderr).

A denied call returns a tool error naming the rule, for example
`Policy denied pump_buy: spending 0.5 SOL exceeds maxSolPerTrade 0.25`. Every
approved action counts against `maxSolPerDay` when it is approved, whether or not
the transaction later lands, so the budget errs on the safe side. An invalid
policy (bad JSON, an unknown rule, an unknown tool name) stops the server from
starting rather than letting it run unguarded. With no policy set, the tools
behave as before. From code: `createServer({ policy: new PolicyGuard({...}) })`.

## Related

- [`@agenti/mcp-binance`](../mcp-binance) is the CEX counterpart.
- [`@agenti/sdk`](../sdk) is the library behind these tools.
