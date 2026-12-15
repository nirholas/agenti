# @three-ws/agentcore-payments-mcp

<!-- three.ws:badges -->
[![GitHub stars](https://img.shields.io/github/stars/nirholas/agentcore-payments-mcp?style=flat&logo=github)](https://github.com/nirholas/agentcore-payments-mcp/stargazers) [![License](https://img.shields.io/github/license/nirholas/agentcore-payments-mcp?style=flat)](https://github.com/nirholas/agentcore-payments-mcp/blob/HEAD/LICENSE) [![Last commit](https://img.shields.io/github/last-commit/nirholas/agentcore-payments-mcp?style=flat)](https://github.com/nirholas/agentcore-payments-mcp/commits) [![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen?style=flat)](https://github.com/nirholas/agentcore-payments-mcp/pulls) [![AI agent friendly](https://img.shields.io/badge/AI%20agents-AGENTS.md%20%2B%20llms.txt-6d5dfc?style=flat)](https://github.com/nirholas/agentcore-payments-mcp/blob/HEAD/AGENTS.md)
<!-- /three.ws:badges -->


`@three-ws/agentcore-payments-mcp` is a Model Context Protocol server, run over stdio, that lets developers give an AI agent a capped x402 spending budget (a Payment Session) without ever handing the agent a private key. It exposes six tools to create, price, pay from, inspect, list and cancel sessions, and it settles in USDC on Solana.

## Install

```bash
npm install @three-ws/agentcore-payments-mcp
```

Or run it with `npx` (no install), as in the quick start below. It needs Node.js `^22.20.0` or `>=24.5.0`.

## Concept

> The agent does not hold a wallet. It proposes spend. Governance enforces policy.

A **Payment Session** is a budget envelope you fund once from your three.ws credits. You hand an agent the session bearer token; the agent calls paid x402 endpoints through this server. The platform's wallet signs every transaction. The session's allowlist, per-transaction ceiling, and total budget are enforced atomically on the server — the agent can never overspend.

## Quick start

```bash
# Configure
export THREE_WS_SESSION="<the value of your __Host-sid cookie>"
export PAYMENT_SESSION_TOKEN="pss_<session-id>_<random>"

# Run
npx @three-ws/agentcore-payments-mcp
```

MCP client config (`~/.cursor/mcp.json`, Claude Desktop, etc.):

```json
{
  "mcpServers": {
    "three-ws-payments": {
      "command": "npx",
      "args": ["-y", "@three-ws/agentcore-payments-mcp"],
      "env": {
        "THREE_WS_SESSION": "<the value of your __Host-sid cookie>",
        "PAYMENT_SESSION_TOKEN": "pss_..."
      }
    }
  }
}
```

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `THREE_WS_SESSION` | For session management tools | The **value** of your `__Host-sid` browser cookie (no `__Host-sid=` prefix; the server sends the cookie for you) for creating/listing/cancelling sessions |
| `PAYMENT_SESSION_TOKEN` | For `pay_with_session` default | Bearer token returned when you created a session; passed as the default when no inline token is provided |
| `THREE_WS_BASE` | No | Base URL (default: `https://three.ws`) |
| `THREE_WS_TIMEOUT_MS` | No | Request timeout in ms (default: 30000) |

## Tools

### `create_payment_session`
Create a new session funded from your credits.

```json
{
  "budget_usd": 10.00,
  "label": "Research agent, June sprint",
  "expiry_seconds": 86400,
  "max_per_tx_usd": 0.50,
  "allowed_hosts": ["api.example.com", "data.provider.io"],
  "network": "solana"
}
```

Returns `{ session, token }`. **The token is shown once — store it immediately.**

### `quote_session_payment`
Read the live x402 price of an endpoint before paying. It makes one unpaid probe request and moves nothing. If you pass `session_id` (needs `THREE_WS_SESSION`), it also replays the price against that session's remaining budget, per-transaction ceiling and host allowlist and returns `would_settle`, `refused_by`, `reason` and `remaining_after_usd`.

```json
{
  "url": "https://api.example.com/data",
  "method": "GET",
  "session_id": "..."
}
```

Returns `{ ok, url, method, price_usd, pricing, outcome, ... }`. Show the price to the user, then call `pay_with_session`.

### `pay_with_session`
Pay an x402 endpoint using a session token. The platform wallet signs; your session's policy is enforced.

```json
{
  "url": "https://api.example.com/data",
  "method": "GET",
  "token": "pss_...",
  "idempotency_key": "run-42-fetch-data"
}
```

Returns `{ ok, paid, result, payment, session }` with the tx hash, explorer link, and updated budget. An endpoint that answers without a 402 is called for free and returns `paid: false`.

If `token` is omitted, the `PAYMENT_SESSION_TOKEN` env var is used.

### `check_payment_session`
Inspect a session's budget, status, and recent payments.

```json
{ "session_id": "...", "include_executions": true }
```

### `list_payment_sessions`
List all sessions for the authenticated user, with aggregate stats.

```json
{ "status": "active", "limit": 20 }
```

### `cancel_payment_session`
Cancel a session and refund the un-spent budget to your credits.

```json
{ "session_id": "..." }
```

## Network support

| Session `network` | Platform payer | USDC contract |
|---|---|---|
| `solana` (default) | `X402_AGENT_SOLANA_SECRET_BASE58` | Solana mainnet USDC |
| `base` | `X402_EVM_AGENT_PRIVATE_KEY` | Base mainnet USDC (0x8335…) |

The `create_payment_session` tool in this package only accepts `network: "solana"` (its default), so sessions created through this MCP server settle in USDC on Solana.

## Integrating with `@three-ws/x402-mcp`

The existing `pay_and_call` tool in `@three-ws/x402-mcp` now accepts `session_token` directly:

```json
{
  "url": "https://api.example.com/endpoint",
  "session_token": "pss_...",
  "confirm": true
}
```

This routes the payment through `/api/pay/execute` instead of signing locally, so the session's governance policy applies.

## Examples

Runnable, no-payment examples live in [`examples/`](./examples):

```bash
node examples/list-tools.mjs       # every tool with its schema and safety annotations
node examples/plan-a-session.mjs   # read live x402 prices, print the policy to authorize
```

Neither one holds a wallet, reads a credential, or calls `pay_with_session`, so
nothing is signed and nothing is spent. `plan-a-session.mjs` is the habit worth
copying: read what an endpoint actually charges before you decide what budget to
authorize. See [`examples/README.md`](./examples/README.md).

## Session lifecycle

```
create (budget debited from credits)
  └─ active → pay_with_session calls spend against budget
       ├─ exhausted (budget fully consumed)
       ├─ expired (TTL elapsed — cron refunds remaining budget)
       └─ cancelled (manual — remaining budget refunded immediately)
```

## Programmatic use

The package entry point exports **`TOOLS`** (every tool definition: `name`, `title`,
`description`, `inputSchema`, `annotations`, `handler`) and **`buildServer()`**, which returns a
fully-registered `McpServer` with no transport attached. Importing is side-effect free and needs
no credential, so you can mount these tools inside a host of your own or inspect the surface
offline; a credential is only required when a handler actually runs.

```js
// run with: THREE_WS_SESSION=<your __Host-sid value> node this-file.mjs
import { TOOLS, buildServer } from '@three-ws/agentcore-payments-mcp';

for (const tool of TOOLS) {
	const kind = tool.annotations.readOnlyHint ? 'read ' : 'write';
	console.log(`${kind} ${tool.name}`);
}

// A tool handler is a plain async function against the live API.
const list = TOOLS.find((t) => t.name === 'list_payment_sessions');
console.log(await list.handler({ limit: 3 }));

// Or hand the whole registered server to your own MCP transport.
buildServer();
```

## Security properties

- **No key exposure**: the session token is a time-bounded, HMAC-signed grant. Compromising it lets an attacker spend up to the remaining budget at allowed hosts — nothing more.
- **Atomic budget enforcement**: concurrent payments use a SQL `UPDATE … WHERE remaining >= amount RETURNING` — two simultaneous requests can never collectively overspend.
- **Allowlist**: if `allowed_hosts` is set, the governor rejects any request to a host not on the list before signing.
- **Per-transaction cap**: `max_per_tx_usd` prevents a single large payment draining the entire budget.
- **SSRF protection**: all x402 target URLs are validated against a public-IP allowlist and DNS-resolved server-side before any payment is signed.

## FAQ

### How do I let an AI agent pay for x402 endpoints without giving it a private key?

Create a Payment Session with `create_payment_session`, which reserves a budget from your three.ws credits and returns a `pss_` bearer token (shown once). Give that token to the agent as `PAYMENT_SESSION_TOKEN`, or pass it as `token` to `pay_with_session`. The platform wallet signs each USDC payment, so the agent never holds a key.

### What credentials does this MCP server need?

Two, for two jobs. `THREE_WS_SESSION` (the value of your `__Host-sid` cookie from a signed-in three.ws browser session) is needed for `create_payment_session`, `check_payment_session`, `list_payment_sessions`, `cancel_payment_session` and for `quote_session_payment` when you pass `session_id`. `PAYMENT_SESSION_TOKEN` is the default token for `pay_with_session`.

### How do I stop an agent from overspending?

Set the limits when you create the session: `budget_usd` (the total ceiling, $0.001 to $1000), `max_per_tx_usd` (a per-payment cap), `allowed_hosts` (only these hosts can be paid) and `expiry_seconds` (60 seconds to 90 days, default 3600). The server enforces them before any money moves, and the budget check is atomic, so two simultaneous payments cannot collectively overspend.

### How do I see the price before paying?

Call `quote_session_payment` with the endpoint `url`. It sends one unpaid request, reads the x402 price, and with a `session_id` tells you whether the session would settle it. Nothing is signed and no credit moves.

### What happens to unspent budget?

Cancelling a session with `cancel_payment_session` refunds the unspent budget to your credits immediately, and an expired session is refunded by a cron job. Payments that already completed are not reversed.

### Which network and token does it pay with?

Sessions created through this server settle in USDC on Solana, the only `network` value `create_payment_session` accepts. Pricing and balances are shown in USD.

### What is the difference between this package and @three-ws/x402-mcp?

This server manages governed sessions: a budget, an allowlist and a per-transaction cap, with the platform wallet signing. The `pay_and_call` tool in `@three-ws/x402-mcp` can also route through a session when you pass `session_token`, and otherwise signs locally with a key you supply.

## License

Apache-2.0, see [LICENSE](./LICENSE).

<!-- three.ws:growth -->
## Support the project

If agentcore-payments-mcp saves you time, **[star it on GitHub](https://github.com/nirholas/agentcore-payments-mcp)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=agentcore-payments-mcp%3A%20Platform-managed%20agent%20payment%20sessions%3A%20create%20a%20budget%2C%20pay%20any%20x402%20endpoint%20without%20holding%20a&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fagentcore-payments-mcp) · [Share on Bluesky](https://bsky.app/intent/compose?text=agentcore-payments-mcp%3A%20Platform-managed%20agent%20payment%20sessions%3A%20create%20a%20budget%2C%20pay%20any%20x402%20endpoint%20without%20holding%20a%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fagentcore-payments-mcp) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fagentcore-payments-mcp) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fagentcore-payments-mcp&t=agentcore-payments-mcp%3A%20Platform-managed%20agent%20payment%20sessions%3A%20create%20a%20budget%2C%20pay%20any%20x402%20endpoint%20without%20holding%20a) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fagentcore-payments-mcp&title=agentcore-payments-mcp%3A%20Platform-managed%20agent%20payment%20sessions%3A%20create%20a%20budget%2C%20pay%20any%20x402%20endpoint%20without%20holding%20a)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/agentcore-payments-mcp` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/agentcore-payments-mcp/issues) or [start a discussion](https://github.com/nirholas/agentcore-payments-mcp/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/agentcore-payments-mcp)](https://github.com/nirholas/agentcore-payments-mcp/graphs/contributors)

## Star history

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/agentcore-payments-mcp&type=Date)](https://www.star-history.com/#nirholas/agentcore-payments-mcp&Date)

<!-- /three.ws:growth -->

<!-- three.ws:ecosystem -->
## Part of three.ws

[three.ws](https://three.ws) is a platform for 3D AI agents with Solana wallets: avatars, a skill marketplace, x402 payments and more than seventy MCP servers. `@three-ws/agentcore-payments-mcp` is one package from it.

- Documentation site: https://nirholas.github.io/agentcore-payments-mcp/
- npm: https://www.npmjs.com/package/@three-ws/agentcore-payments-mcp
- Canonical source: https://github.com/nirholas/three.ws (this repository is a generated mirror of `packages/agentcore-payments-mcp`)
- Agent-readable summary: [llms.txt](./llms.txt) and [AGENTS.md](./AGENTS.md)
- Issues and ideas: https://github.com/nirholas/agentcore-payments-mcp/issues
<!-- /three.ws:ecosystem -->
