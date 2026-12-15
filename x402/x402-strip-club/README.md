<div align="center">

<a href="https://three.ws/club"><img src="docs/media/banner.png" alt="x402 Strip Club: tip $0.001 in USDC and the dancer takes the stage. x402, Solana, MCP." width="100%"></a>

# x402 Strip Club

**A self-hostable 3D nightclub in the browser where the dancers only perform when someone pays them over HTTP.**
Tip **$0.001 USDC** with the [x402](https://x402.org) payment protocol on **Solana** and a dancer takes the stage, live, for everyone in the room.
Humans tip with a wallet. AI agents tip by answering an `HTTP 402 Payment Required`, or through the built-in **MCP server**.

[![Live club](https://img.shields.io/badge/live%20club-three.ws%2Fclub-ff2bd6?style=for-the-badge)](https://three.ws/club)
[![Docs](https://img.shields.io/badge/docs-read-22e3ff?style=for-the-badge)](https://github.com/nirholas/x402-strip-club/tree/main/docs)

[![npm](https://img.shields.io/npm/v/x402-strip-club.svg?color=cb3837)](https://www.npmjs.com/package/x402-strip-club)
[![npm downloads](https://img.shields.io/npm/dm/x402-strip-club.svg)](https://www.npmjs.com/package/x402-strip-club)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![x402 v2](https://img.shields.io/badge/x402-v2%20exact-ff2bd6.svg)](docs/payments-x402.md)
[![Solana USDC](https://img.shields.io/badge/Solana-USDC-14F195.svg)](docs/payments-x402.md)
[![MCP server](https://img.shields.io/badge/MCP-server-8A2BE2.svg)](docs/mcp.md)
[![three.js](https://img.shields.io/badge/three.js-WebGL-black.svg)](https://threejs.org)
[![Node 22+](https://img.shields.io/badge/node-%3E%3D22-339933.svg)](package.json)
[![llms.txt](https://img.shields.io/badge/llms.txt-yes-555.svg)](llms.txt)
[![Open in GitHub Codespaces](https://img.shields.io/badge/Codespaces-open-24292f.svg?logo=github)](https://codespaces.new/nirholas/x402-strip-club?quickstart=1)

[Live club](https://three.ws/club) ·
[Quick start](#quick-start) ·
[Tip from an AI agent](#tip-from-an-ai-agent-in-3-lines) ·
[MCP and plugins](#use-it-from-claude-chatgpt-cursor-vs-code-gemini-grok) ·
[API](#api) ·
[Docs](#documentation)

**English** · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md)

</div>

<p align="center"><img src="docs/media/screenshot.png" alt="Three dancers on neon-lit stages in the 3D club, with the tip menu, live feed and leaderboard" width="90%"></p>

<p align="center"><img src="docs/media/demo.gif" alt="Demo mode: tipping Nyx $0.001 for the Thriller routine puts her on stage, the tip lands in the feed, then she goes back to idle" width="70%">&nbsp;<img src="docs/media/mobile.png" alt="The club on a phone: the pole up close with its tip button, reactions on top and the how-it-works sheet below" width="18%"></p>

## What it is

- **A 3D nightclub game** built with three.js: walk in from the alley, pay the cover at the door, pick one of three dancers (Nyx, Ari, Sable) and a routine, press **Tip**. The dancer walks out from backstage and performs. Everyone connected sees it at the same moment, with a live tip feed, a leaderboard and a viewer count.
- **A real x402 merchant.** Every tip is an x402 v2 payment (`exact` scheme, USDC on Solana) that **your own server** verifies and settles. No facilitator, no third party, no account, no API key. The default price is $0.001 per dance and $0.01 for the cover.
- **Built for AI agents.** Any agent that speaks x402 can tip with two HTTP requests. Agents that speak MCP get eight tools (`tip_dancer`, `leaderboard`, `get_payment_requirements` ...). The club publishes `/.well-known/x402`, `/openapi.json`, `/llms.txt`, an MCP server card and an A2A agent card so agents and directories can find it.
- **Three ways to run:** a static demo with simulated tips (any static host, GitHub Pages included), the Node server in demo mode (free tips, no wallet), or the Node server in x402 mode (real USDC on devnet or mainnet).

## Why this?

Many x402 examples stop at a single paid endpoint. This is a complete merchant
you can read in an afternoon and run as is:

- **It settles its own payments.** Verification is offline and strict (exact
  amount, mint, recipient, allowed instructions, replay guard), then the server
  simulates, sends and confirms the transaction itself. No facilitator account.
- **The payment does something you can see.** Everyone in the room watches the
  dancer perform the moment a tip settles, so it is a good way to demo x402 to
  people who have never heard of it.
- **Humans and agents share one price list.** A wallet in the browser and an MCP
  tool call pay the same `402`, with spend caps on the agent side.
- **Free to try.** Demo mode and the static build need no wallet and no RPC.

> **Content.** This is a stylised, non-explicit nightclub and pole-dance game: clothed avatars dance routines such as rumba, hip hop, capoeira and pole spins. There is no nudity and no sexual content.

## Quick start

**Play now:** <https://three.ws/club> (the live club on three.ws: tip real USDC on Solana with a wallet).

**Run it locally** (Node 22+):

```sh
git clone https://github.com/nirholas/x402-strip-club.git
cd x402-strip-club
npm install
npm run dev            # http://localhost:5173  (client + API, demo mode)
```

Open <http://localhost:5173/?express> to skip the alley and go straight inside.

**Production server** (serves the built club and the API on port 8787):

```sh
npm run build && npm start                     # demo mode
CLUB_PAYMENTS=x402 SOLANA_NETWORK=devnet CLUB_PAY_TO=<your wallet> npm start   # real USDC on devnet
```

**Docker:**

```sh
docker build -t x402-strip-club .
docker run -p 8787:8787 x402-strip-club                     # demo mode
docker run -p 8787:8787 --env-file .env x402-strip-club     # your config
docker compose up -d --build                                # with Postgres
```

**Headless (API + MCP only, no 3D page), from npm:**

```sh
npx -y -p x402-strip-club x402-strip-club
```

Walkthrough: [run the club locally](docs/tutorials/01-run-the-club-locally.md), then [accept real tips on devnet](docs/tutorials/02-accept-real-tips-on-devnet.md).

## Tip from an AI agent in 3 lines

The price is the `402`. Ask, pay exactly that, ask again with the proof (a club in x402 mode; a demo club skips the 402 and books the dance for free):

```sh
curl -i "http://localhost:8787/api/x402/dance-tip?dancer=1&dance=rumba"      # 402 + PAYMENT-REQUIRED (the price)
# sign one USDC TransferChecked to payTo for `amount`, base64 a PaymentPayload, then:
curl -H "PAYMENT-SIGNATURE: $PAYMENT" "http://localhost:8787/api/x402/dance-tip?dancer=1&dance=rumba"   # 200 ticket
```

Or let the bundled script do the signing with an agent wallet:

```sh
node examples/tip-agent.mjs --url http://localhost:8787 --dancer 1 --dance rumba --dry-run          # quote only (x402 mode)
node examples/tip-agent.mjs --url http://localhost:8787 --keypair ./agent.json --dancer 1 --dance rumba
```

Or give your agent the MCP server and say *"tip Nyx for a rumba"*. In demo mode tips are free. The same calls work against the original club at <https://three.ws> (real USDC on Solana mainnet).

## How x402 works here

```mermaid
sequenceDiagram
    autonumber
    participant A as Browser or AI agent
    participant C as Club server
    participant S as Solana
    A->>C: GET /api/x402/dance-tip?dancer=1&dance=rumba
    C-->>A: 402 Payment Required + PAYMENT-REQUIRED (exact, USDC, amount 1000, payTo)
    Note over A: build + sign a tx with one USDC TransferChecked
    A->>C: same GET + PAYMENT-SIGNATURE: base64(PaymentPayload)
    C->>C: verify offline (instructions, mint, recipient, amount, signature, replay)
    C->>S: simulate, send, confirm
    S-->>C: confirmed
    C-->>A: 200 ticket + PAYMENT-RESPONSE (transaction, payer)
    C--)A: tip broadcast to every viewer (SSE), the dancer performs
```

- **x402 v2, `exact` scheme, SVM.** Amounts are USDC atomics (`"1000"` = $0.001). Mainnet is `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`, devnet `solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1`.
- **Self-settling.** The server checks that the transaction does nothing but pay the exact price to its wallet, then simulates, sends and confirms it itself. Replays are rejected.
- **Optional fee sponsoring.** Set `CLUB_FEE_PAYER_KEY` and buyers need only USDC; standard `@x402/svm` clients then work unchanged. Without it, buyers pay the ~0.000005 SOL network fee.

Full details, error codes and the mainnet checklist: [docs/payments-x402.md](docs/payments-x402.md).

## Use it from Claude, ChatGPT, Cursor, VS Code, Gemini, Grok

The MCP server ships in two forms:

| | Transport | Can pay? | Use it for |
|---|---|---|---|
| `x402-strip-club-mcp` (this package) | stdio | Yes, from an agent wallet you configure, within spend caps | Claude Code, Claude Desktop, Cursor, VS Code, Windsurf, Gemini CLI |
| `https://<your-club>/mcp` (every club server) | Streamable HTTP | No, never holds keys; returns the x402 requirements (demo clubs tip for free) | claude.ai, ChatGPT, OpenAI / xAI APIs, any remote MCP client |

Tools: `club_info`, `list_dancers`, `list_dances`, `recent_tips`, `leaderboard`, `get_payment_requirements`, `tip_dancer`, `pay_cover`. Resources: `llms.txt`, the API and payment docs, live club info. Prompts: `tip-a-dancer`, `club-report`.

Which club the stdio server talks to: `--url` or `X402_STRIP_CLUB_URL`; otherwise `http://localhost:8787` if a club answers there, else `https://three.ws`. To let it pay, set `X402_STRIP_CLUB_KEYPAIR=/path/to/agent.json` (or `SOLANA_PRIVATE_KEY`); caps default to `X402_STRIP_CLUB_MAX_USDC=0.01` per call and `X402_STRIP_CLUB_SESSION_MAX_USDC=0.05` per session.

<details open>
<summary><b>Claude Code</b></summary>

```sh
claude mcp add x402-strip-club -- npx -y -p x402-strip-club x402-strip-club-mcp
# a specific club, with an agent wallet:
claude mcp add x402-strip-club -e X402_STRIP_CLUB_URL=https://your-club.example.com -e X402_STRIP_CLUB_KEYPAIR=$HOME/agent.json -- npx -y -p x402-strip-club x402-strip-club-mcp
# remote (no keys):
claude mcp add --transport http x402-strip-club https://your-club.example.com/mcp
```

As a plugin (MCP server + skill):

```text
/plugin marketplace add nirholas/x402-strip-club
/plugin install x402-strip-club@x402-strip-club
```

Inside a clone of this repo, `.mcp.json` already registers the server.
</details>

<details>
<summary><b>Claude Desktop</b></summary>

Settings → Developer → Edit Config (`claude_desktop_config.json`):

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

</details>

<details>
<summary><b>claude.ai (custom connector)</b></summary>

Settings → Connectors → **Add custom connector**. Name `x402 Strip Club`, URL `https://your-club.example.com/mcp`. No authentication. The club must be reachable over public HTTPS.
</details>

<details>
<summary><b>ChatGPT (developer mode connector)</b></summary>

Settings → Apps & Connectors → Advanced settings → turn on **Developer mode**. Then **Create** a connector: name `x402 Strip Club`, MCP server URL `https://your-club.example.com/mcp`, authentication **No authentication**. In a chat, enable it from the tools menu and ask *"what's on the leaderboard at the club?"*. Requires a publicly reachable HTTPS club.
</details>

<details>
<summary><b>Cursor</b></summary>

[![Add to Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](https://cursor.com/en/install-mcp?name=x402-strip-club&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIi1wIiwieDQwMi1zdHJpcC1jbHViIiwieDQwMi1zdHJpcC1jbHViLW1jcCJdfQ==)

Or `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "x402-strip-club": {
      "command": "npx",
      "args": ["-y", "-p", "x402-strip-club", "x402-strip-club-mcp"]
    }
  }
}
```

Remote: `{ "mcpServers": { "x402-strip-club": { "url": "https://your-club.example.com/mcp" } } }`
</details>

<details>
<summary><b>VS Code (GitHub Copilot agent mode)</b></summary>

```sh
code --add-mcp '{"name":"x402-strip-club","command":"npx","args":["-y","-p","x402-strip-club","x402-strip-club-mcp"]}'
```

Or `.vscode/mcp.json`:

```json
{
  "servers": {
    "x402-strip-club": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "-p", "x402-strip-club", "x402-strip-club-mcp"]
    }
  }
}
```

Remote: `{ "servers": { "x402-strip-club": { "type": "http", "url": "https://your-club.example.com/mcp" } } }`
</details>

<details>
<summary><b>Windsurf</b></summary>

`~/.codeium/windsurf/mcp_config.json`:

```json
{
  "mcpServers": {
    "x402-strip-club": {
      "command": "npx",
      "args": ["-y", "-p", "x402-strip-club", "x402-strip-club-mcp"]
    }
  }
}
```

Remote: `{ "mcpServers": { "x402-strip-club": { "serverUrl": "https://your-club.example.com/mcp" } } }`
</details>

<details>
<summary><b>Gemini CLI</b></summary>

```sh
gemini extensions install https://github.com/nirholas/x402-strip-club
# or just the server:
gemini mcp add x402-strip-club npx -y -p x402-strip-club x402-strip-club-mcp
```

Remote, in `~/.gemini/settings.json`: `{ "mcpServers": { "x402-strip-club": { "httpUrl": "https://your-club.example.com/mcp" } } }`
</details>

<details>
<summary><b>Grok (xAI API remote MCP tool)</b></summary>

```sh
curl https://api.x.ai/v1/responses \
  -H "Authorization: Bearer $XAI_API_KEY" -H "Content-Type: application/json" \
  -d '{
    "model": "grok-4",
    "input": "Who is the top dancer at the club today?",
    "tools": [{ "type": "mcp", "server_label": "x402_strip_club", "server_url": "https://your-club.example.com/mcp" }]
  }'
```

</details>

<details>
<summary><b>OpenAI Responses API</b></summary>

```sh
curl https://api.openai.com/v1/responses \
  -H "Authorization: Bearer $OPENAI_API_KEY" -H "Content-Type: application/json" \
  -d '{
    "model": "gpt-5",
    "input": "Quote the price of a spin for dancer 2 at the club.",
    "tools": [{
      "type": "mcp",
      "server_label": "x402_strip_club",
      "server_url": "https://your-club.example.com/mcp",
      "require_approval": { "never": { "tool_names": ["club_info", "list_dancers", "list_dances", "recent_tips", "leaderboard", "get_payment_requirements"] } }
    }]
  }'
```

</details>

<details>
<summary><b>Any other MCP client, A2A agents, x402 directories</b></summary>

- stdio: `npx -y -p x402-strip-club x402-strip-club-mcp` (`--help` for options)
- Streamable HTTP: `POST https://<club>/mcp` (stateless JSON-RPC 2.0; protocol versions 2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05)
- MCP server card: `/.well-known/mcp/server-card.json` and `/.well-known/mcp.json`
- A2A agent card: `/.well-known/agent-card.json`
- x402 discovery: `/.well-known/x402`; OpenAPI 3.1 with `x-402` payment info: `/openapi.json`
- Language models: `/llms.txt`, `/llms-full.txt`
- MCP Registry metadata: [server.json](server.json) (`io.github.nirholas/x402-strip-club`)

</details>

Per-client details, troubleshooting and the safety model: [docs/mcp.md](docs/mcp.md) and [docs/agents.md](docs/agents.md).

**On Glama:** [![x402-strip-club MCP server on Glama](https://glama.ai/mcp/servers/nirholas/x402-strip-club/badges/score.svg)](https://glama.ai/mcp/servers/nirholas/x402-strip-club)
The [Glama listing](https://glama.ai/mcp/servers/nirholas/x402-strip-club) shows the tools and their quality score, and lets you try the server in the browser with the [MCP Inspector](https://glama.ai/mcp/inspector) before installing it.

## API

All JSON, CORS open. Full reference: [docs/api.md](docs/api.md); machine-readable: `/openapi.json`.

| Route | What |
|---|---|
| `GET /api/x402/dance-tip?dancer=1..3&dance=<style>` | **Paid** (tip price). Books a routine, returns a ticket |
| `GET /api/x402/club-cover` | **Paid** (cover price, free when 0). Returns a door pass with a tier |
| `GET /api/club/config` | Mode, network, prices, payTo, dancers, styles |
| `GET /api/club/tips?limit=&dancer=` | Recent tips, newest first |
| `GET /api/club/tips/stream` | Server-Sent Events: `hello`, `tip`, `presence` |
| `GET /api/club/leaderboard?window=hour\|day\|week\|all` | Totals per dancer |
| `POST /api/club/presence` | Viewer heartbeat |
| `POST /api/x402-checkout?action=prepare\|encode` | Browser checkout helpers |
| `POST /api/solana-rpc` | Read-only, allowlisted RPC proxy |
| `POST /mcp` | MCP (Streamable HTTP) |
| `GET /.well-known/x402`, `/openapi.json`, `/llms.txt`, `/llms-full.txt` | Discovery |
| `GET /.well-known/mcp.json`, `/.well-known/mcp/server-card.json`, `/.well-known/agent-card.json` | Agent discovery |
| `GET /api/health`, `/metrics` | Health and Prometheus metrics |

Routines: `hiphop`, `rumba`, `silly`, `thriller`, `capoeira`, `offabean`, `twerk` (pole), `spin`, `climb`, `combo` (multi-step).

## Configuration

Environment variables (or `.env`; see [.env.example](.env.example)). The important ones:

| Variable | Default | |
|---|---|---|
| `CLUB_PAYMENTS` | `demo` | `demo` (free, simulated) or `x402` (real USDC) |
| `SOLANA_NETWORK` | `mainnet` | `mainnet` or `devnet` |
| `CLUB_PAY_TO` | | Wallet that receives tips (required for `x402`) |
| `SOLANA_RPC_URL` | public endpoint | Use your own in production |
| `CLUB_TIP_PRICE` / `CLUB_COVER_PRICE` | `0.001` / `0.01` | USDC |
| `CLUB_FEE_PAYER_KEY` | | Optional fee sponsor keypair |
| `DATABASE_URL` | | Postgres; unset = in memory |
| `CLUB_NAME`, `CLUB_DANCERS` | `x402 Strip Club`, `Nyx,Ari,Sable` | Branding |
| `CLUB_PUBLIC_URL` | from request | Absolute URL used in discovery docs |

Everything else: [docs/configuration.md](docs/configuration.md).

## Deploy

One Node process behind HTTPS, optional Postgres, your own RPC. Docker image, Compose file with Postgres, systemd unit, Caddy and nginx configs and a production checklist are in [docs/deploy.md](docs/deploy.md). The static demo deploys to GitHub Pages with the included workflow.

## Documentation

| | |
|---|---|
| [Getting started](docs/getting-started.md) | Run it locally in minutes |
| [Payments with x402](docs/payments-x402.md) | Pricing, signing, verification, settlement, error codes |
| [API reference](docs/api.md) | Every route |
| [MCP server](docs/mcp.md) | Tools, transports, spend caps, every client |
| [AI agents](docs/agents.md) | Discovery, paying the 402, skills, safety |
| [Configuration](docs/configuration.md) | Every environment variable |
| [Architecture](docs/architecture.md) | Client, server, stores, live room |
| [Assets](docs/assets.md) | Venues, audio, avatars and licenses |
| [Deploy](docs/deploy.md) | Docker, Postgres, proxies, static hosting |
| [Troubleshooting](docs/troubleshooting.md) | Common problems |
| [Tutorials](docs/tutorials/README.md) | Local run, devnet tips, agent tips, Docker + Postgres, customizing |

Working on the code with an AI assistant? Start with [AGENTS.md](AGENTS.md). What comes next: [ROADMAP.md](ROADMAP.md). Help: [SUPPORT.md](SUPPORT.md).

## FAQ

<details>
<summary><b>Does it move real money?</b></summary>

Only with `CLUB_PAYMENTS=x402`. The default is demo mode: tips are free and simulated. Use `SOLANA_NETWORK=devnet` with devnet USDC from <https://faucet.circle.com> to test real payments without real money. The live club at <https://three.ws/club> takes real USDC on mainnet.
</details>

<details>
<summary><b>Do I need a facilitator, an API key or an account?</b></summary>

No. The server verifies and settles payments itself over a Solana RPC. Use your own RPC endpoint in production; the public ones are rate-limited.
</details>

<details>
<summary><b>Who pays the network fee?</b></summary>

The buyer, about 0.000005 SOL, unless you set `CLUB_FEE_PAYER_KEY`; then the club sponsors fees and buyers need only USDC. See [payments-x402.md](docs/payments-x402.md).
</details>

<details>
<summary><b>Can an AI agent overspend?</b></summary>

The stdio MCP server pays only Circle USDC and stops at `X402_STRIP_CLUB_MAX_USDC` per call (default 0.01) and `X402_STRIP_CLUB_SESSION_MAX_USDC` per session (default 0.05). The remote `/mcp` endpoint holds no keys and never pays. Give each agent its own small wallet.
</details>

<details>
<summary><b>Can I change the dancers, prices, music or venue?</b></summary>

Yes: names and prices are environment variables, and [tutorial 5](docs/tutorials/05-customize-dancers-music-and-venue.md) covers music, routines and the venue. Avatars load at runtime from `CLUB_ASSET_ORIGIN`.
</details>

<details>
<summary><b>Is it explicit?</b></summary>

No. Clothed, stylised avatars dance routines such as rumba, hip hop and pole spins. Contributions must keep it that way.
</details>

<details>
<summary><b>It does not work. Where do I look?</b></summary>

[docs/troubleshooting.md](docs/troubleshooting.md), then [SUPPORT.md](SUPPORT.md).
</details>

## Credits and license

Extracted from [three.ws](https://three.ws), where the original club runs on Solana mainnet. Built with [three.js](https://threejs.org), [postprocessing](https://github.com/pmndrs/postprocessing), [@solana/web3.js](https://github.com/solana-foundation/solana-web3.js) and the [x402](https://x402.org) protocol. Venue and audio assets are CC0 or CC BY 4.0 (credited on screen); see [NOTICE](NOTICE) and [docs/assets.md](docs/assets.md). Avatars and animation clips load at runtime from `CLUB_ASSET_ORIGIN` and are not part of this repository.

If the club is useful to you, you can [sponsor the maintainer](https://github.com/sponsors/nirholas).

Code licensed under [Apache-2.0](LICENSE). Contributions welcome: [CONTRIBUTING.md](CONTRIBUTING.md). Security reports: [SECURITY.md](SECURITY.md).

<sub>Keywords: x402, x402 protocol, HTTP 402 Payment Required, agentic payments, AI agent payments, micropayments, pay-per-request API, USDC, Solana, stablecoin tips, MCP server, Model Context Protocol, Claude, ChatGPT connector, Cursor, Gemini CLI, Grok, A2A agent card, three.js, WebGL, 3D nightclub, browser game, multiplayer, self-hosted, open source, Node.js.</sub>
