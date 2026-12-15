# MCP server

<!-- description: The x402 Strip Club MCP server: eight tools, stdio and Streamable HTTP transports, spend caps, and setup for Claude, ChatGPT, Cursor, VS Code, Gemini CLI and Grok. -->

The club speaks the [Model Context Protocol](https://modelcontextprotocol.io), so
Claude, ChatGPT, Cursor, VS Code, Gemini, Grok and any other MCP client can read
the room and tip dancers. There are two transports over one set of tools:

| | `x402-strip-club-mcp` (stdio) | `https://<club>/mcp` (Streamable HTTP) |
|---|---|---|
| Runs | On your machine, launched by the client | Inside every club server |
| Talks to | Any club (`--url`) | The club it runs in |
| Pays real USDC | Yes, from an agent wallet you configure, within spend caps | Never: it holds no keys and returns the x402 requirements |
| Demo-mode tips | Yes | Yes |
| Good for | Claude Code, Claude Desktop, Cursor, VS Code, Windsurf, Gemini CLI | claude.ai, ChatGPT, OpenAI and xAI APIs, hosted agents |

Both implement MCP protocol versions `2025-11-25`, `2025-06-18`, `2025-03-26` and
`2024-11-05`, written without an SDK (plain JSON-RPC 2.0) so the server has no
extra dependencies.

## Tools

| Tool | Read-only | What it does |
|---|---|---|
| `club_info` | yes | Mode (demo or x402), network, prices, payTo, dancers, watch URL. Falls back to probing the 402 on hosts without `/api/club/config` (three.ws) |
| `list_dancers` | yes | Dancer ids and names |
| `list_dances` | yes | Routine keys, labels, lengths, kind (free-floor, pole, routine) |
| `recent_tips` | yes | Latest tips: dancer, routine, payer, amount, transaction |
| `leaderboard` | yes | Totals per dancer for `hour`, `day`, `week` or `all` |
| `get_payment_requirements` | yes | The x402 `PaymentRequired` for a tip or the cover, without paying. In demo mode it reports "free" and sends nothing, so it never books a dance by accident |
| `tip_dancer` | no | `dancer`, `dance`, optional `max_usdc` and `expected_usdc`. Demo: books for free. x402: pays if a wallet is configured, else returns the requirements. With `expected_usdc` (the price the user approved, e.g. `"0.001"`) it refuses before signing if the club now asks any other amount; without it, it never pays more than the last `get_payment_requirements` quote for the same tip in this session |
| `pay_cover` | no | Optional `max_usdc` and `expected_usdc` (as for `tip_dancer`). Pays the cover and returns a door pass (tier, expiry) |

Every result has a short text summary and `structuredContent` (JSON). The read-only
tools carry `readOnlyHint: true`; the paying tools carry `destructiveHint: true`
so clients ask before running them.

Resources: `x402-strip-club://docs/llms.txt`, `.../docs/api.md`,
`.../docs/payments-x402.md`, `.../docs/mcp.md` and `x402-strip-club://club/info`
(live JSON). Prompts: `tip-a-dancer` (quote, ask, tip, report) and `club-report`
(read-only summary).

## The stdio server

```sh
npx -y -p x402-strip-club x402-strip-club-mcp --help
```

Once the package is on npm, `npx -y x402-strip-club-mcp` works too. From a clone,
`node bin/mcp.mjs`.

| Setting | Default | Meaning |
|---|---|---|
| `--url` / `X402_STRIP_CLUB_URL` | see below | The club to talk to |
| `X402_STRIP_CLUB_KEYPAIR` | none | Path to a Solana CLI keypair JSON for the agent wallet |
| `SOLANA_PRIVATE_KEY` | none | Alternative: base58 secret key (or a JSON byte array) |
| `X402_STRIP_CLUB_MAX_USDC` | `0.01` | Most it will pay in one call |
| `X402_STRIP_CLUB_SESSION_MAX_USDC` | `0.05` | Most it will pay while the process lives |
| `X402_STRIP_CLUB_RPC_URL` / `SOLANA_RPC_URL` | network's public RPC | Used only to fetch a recent blockhash when paying |

Which club, when no URL is given: `http://localhost:8787` if a club answers
`/api/health` there within 0.8 s at startup, otherwise `https://three.ws`, the
original club, which takes **real USDC on Solana mainnet**. With no wallet
configured nothing can be paid, so the fallback is safe to explore.

When it pays, it builds the transaction itself (compute budget plus one USDC
`TransferChecked`, fee payer from `extra.feePayer` or the agent), signs it with
the agent key and sends it as `PAYMENT-SIGNATURE`. It pays only Circle USDC
(the exact mainnet or devnet mint, 6 decimals): a payment option that is merely
labelled "USDC" with another mint is ignored. The spend is reserved before
signing, so caps hold even with parallel calls. Once the signed transaction has
been handed to the club it counts against the caps even if the club then refuses
it, because the club holds a transaction it could still land; the refusal
message says so.

`tip_dancer` and `pay_cover` never sign a second payment for an outcome they do
not know yet. When the club answers with `retrySamePayment`, with `429
payment_in_progress` (waiting `Retry-After`, at most 10 s), or the connection
drops, they resend the **same** signed payment up to 3 times within the call. If
the outcome is still unknown, the result is
`{ "ok": false, "paid": "unknown", "status": "pending" }` with the instruction not
to sign a new payment: calling the tool again with the same arguments within two
minutes resends that same payment (it is kept per resource URL for 120 s, for the
same price only). `examples/tip-agent.mjs` does the same (up to 6 resends) and
exits with code 1 and "do not pay again" if the outcome is still unknown.

Logs go to stderr; stdout carries only JSON-RPC.

## The remote endpoint

Every club server answers MCP at `/mcp`: stateless, JSON responses (no SSE),
batches of at most 20 messages (a larger batch gets `400`, "Invalid Request: a
batch holds at most 20 messages"), run 4 at a time. Each tool call counts
against the calling client's own rate limits, as if it had called the HTTP API
directly. `GET` returns 405, `DELETE` returns 200 (there are no sessions).
Inside the server the tools call the club over the loopback address, never the
`Host` header, so a forged host cannot make the server fetch other sites.

```sh
curl -s localhost:8787/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"leaderboard","arguments":{"window":"day"}}}'
```

Hosted clients (claude.ai, ChatGPT, OpenAI and xAI APIs) need the club on public
HTTPS. Set `CLUB_PUBLIC_URL` so links in results use your domain. Without it the
club builds links from the `Host` header (a malformed one falls back to
`localhost`), and discovery documents vary by `Host`.

## Client setup

Replace `https://your-club.example.com` with your club. The stdio command is the
same everywhere:

```sh
npx -y -p x402-strip-club x402-strip-club-mcp
```

### Claude Code

```sh
claude mcp add x402-strip-club -- npx -y -p x402-strip-club x402-strip-club-mcp
claude mcp add x402-strip-club -e X402_STRIP_CLUB_URL=https://your-club.example.com -e X402_STRIP_CLUB_KEYPAIR=$HOME/agent.json -- npx -y -p x402-strip-club x402-strip-club-mcp
claude mcp add --transport http x402-strip-club https://your-club.example.com/mcp
```

Plugin with the MCP server and the agent skill:

```text
/plugin marketplace add nirholas/x402-strip-club
/plugin install x402-strip-club@x402-strip-club
```

The plugin runs `bin/mcp.mjs` from the plugin folder. Reading and demo tips work
immediately; paying needs `@solana/web3.js`, so for a paying agent use the `npx`
command above. A clone of this repository registers the server for Claude Code
through [.mcp.json](../.mcp.json).

### Claude Desktop

`claude_desktop_config.json` (Settings → Developer → Edit Config):

```json
{
  "mcpServers": {
    "x402-strip-club": {
      "command": "npx",
      "args": ["-y", "-p", "x402-strip-club", "x402-strip-club-mcp"],
      "env": { "X402_STRIP_CLUB_URL": "http://localhost:8787" }
    }
  }
}
```

### claude.ai

Settings → Connectors → Add custom connector. URL
`https://your-club.example.com/mcp`, no authentication.

### ChatGPT

Settings → Apps & Connectors → Advanced settings → Developer mode on. Create a
connector with MCP server URL `https://your-club.example.com/mcp` and
"No authentication". Enable it in a chat from the tools menu.

### Cursor

[Add to Cursor](https://cursor.com/en/install-mcp?name=x402-strip-club&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIi1wIiwieDQwMi1zdHJpcC1jbHViIiwieDQwMi1zdHJpcC1jbHViLW1jcCJdfQ==),
or `~/.cursor/mcp.json`:

```json
{ "mcpServers": { "x402-strip-club": { "command": "npx", "args": ["-y", "-p", "x402-strip-club", "x402-strip-club-mcp"] } } }
```

Remote: `{ "mcpServers": { "x402-strip-club": { "url": "https://your-club.example.com/mcp" } } }`.
This repository ships [.cursor/mcp.json](../.cursor/mcp.json) for working on it.

### VS Code

```sh
code --add-mcp '{"name":"x402-strip-club","command":"npx","args":["-y","-p","x402-strip-club","x402-strip-club-mcp"]}'
```

Or `.vscode/mcp.json` (this repository has [one](../.vscode/mcp.json)):

```json
{ "servers": { "x402-strip-club": { "type": "http", "url": "https://your-club.example.com/mcp" } } }
```

### Windsurf

`~/.codeium/windsurf/mcp_config.json`: the same `mcpServers` block as Cursor; for
remote use `"serverUrl": "https://your-club.example.com/mcp"`.

### Gemini CLI

```sh
gemini extensions install https://github.com/nirholas/x402-strip-club
gemini mcp add x402-strip-club npx -y -p x402-strip-club x402-strip-club-mcp
```

The extension ([gemini-extension.json](../gemini-extension.json)) runs `bin/mcp.mjs`
and loads the agent skill as context. Remote, in `~/.gemini/settings.json`:
`{ "mcpServers": { "x402-strip-club": { "httpUrl": "https://your-club.example.com/mcp" } } }`.

### Grok (xAI API)

```sh
curl https://api.x.ai/v1/responses \
  -H "Authorization: Bearer $XAI_API_KEY" -H "Content-Type: application/json" \
  -d '{"model":"grok-4","input":"Who is the top dancer today?","tools":[{"type":"mcp","server_label":"x402_strip_club","server_url":"https://your-club.example.com/mcp"}]}'
```

### OpenAI Responses API

```sh
curl https://api.openai.com/v1/responses \
  -H "Authorization: Bearer $OPENAI_API_KEY" -H "Content-Type: application/json" \
  -d '{"model":"gpt-5","input":"Quote a spin for dancer 2.","tools":[{"type":"mcp","server_label":"x402_strip_club","server_url":"https://your-club.example.com/mcp","require_approval":{"never":{"tool_names":["club_info","list_dancers","list_dances","recent_tips","leaderboard","get_payment_requirements"]}}}]}'
```

### MCP Inspector

```sh
npx @modelcontextprotocol/inspector node bin/mcp.mjs --url http://localhost:8787
```

## Registries and directories

- **MCP Registry**: [server.json](../server.json) describes the npm package as
  `io.github.nirholas/x402-strip-club` (`package.json` carries the matching
  `mcpName`). After `npm publish`, publish it with `mcp-publisher publish`. A
  hosted club can add a `remotes` entry:
  `"remotes": [{ "type": "streamable-http", "url": "https://your-club.example.com/mcp" }]`.
- **Smithery**: [smithery.yaml](../smithery.yaml) builds the Docker image and
  serves `/mcp` from a demo-mode club.
- **Server cards**: every club serves `/.well-known/mcp/server-card.json` and
  `/.well-known/mcp.json`, plus `/.well-known/agent-card.json` for A2A
  directories and `/.well-known/x402` for x402 directories.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `paid: "unknown"`, `status: "pending"` | The payment was sent but not seen confirmed. Do not pay again: call the same tool with the same arguments within two minutes to resend the same payment, or check `recent_tips` |
| `payment_required` from `tip_dancer` | Nothing was paid: no wallet is configured, or you are on the remote endpoint. Set `X402_STRIP_CLUB_KEYPAIR` on the stdio server |
| `spend_cap` | The price or the session total is above the caps. Refused payments that were already handed to the club count too. Raise `X402_STRIP_CLUB_MAX_USDC` / `X402_STRIP_CLUB_SESSION_MAX_USDC` deliberately |
| `price_changed` | The club now asks a different amount than the `expected_usdc` you passed, or more than `get_payment_requirements` quoted for this resource in this session. Nothing was signed or paid: quote again and ask the user before paying the new price |
| `insufficient_funds` | The agent wallet needs USDC, and a little SOL when the club does not sponsor fees |
| `Paying needs @solana/web3.js` | You ran `bin/mcp.mjs` from a folder without `node_modules`. Use the `npx` command or `npm install` |
| The client shows no tools | Run the command in a terminal: it should wait silently on stdin. `--help` prints options; logs go to stderr |
| Wrong club | Pass `--url` or `X402_STRIP_CLUB_URL`; the startup log line on stderr names the club |
