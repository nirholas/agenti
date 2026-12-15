# Configuration

<!-- description: Every environment variable of the x402 Strip Club server: payments, network, prices, fee sponsoring, storage, branding, limits and admin. -->

The server is configured with environment variables. `npm start` and Docker read
them from the environment; copy [.env.example](../.env.example) to `.env` for a
starting point. With nothing set the club runs in demo mode with an in-memory
store, which is fine for development.

Invalid settings stop the server at startup with a message naming the variable.

## Server

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8787` | Port to listen on |
| `HOST` | `0.0.0.0` | Interface to bind |
| `CLUB_PUBLIC_URL` | derived from the request | Absolute base URL used in `/.well-known/x402`, `/openapi.json`, MCP results and payment `resource` URLs. Set it in production; in x402 mode the server warns at startup when it is missing. Without it, URLs come from the `Host` header (a malformed one falls back to `localhost:PORT`) and discovery responses send `Vary: Host` |
| `CLUB_TRUST_PROXY` | `0` | `1` takes the client IP from `X-Forwarded-For`. Only enable it behind a proxy that sets that header |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error`. Logs are one JSON object per line |

## Payments

| Variable | Default | Description |
|---|---|---|
| `CLUB_PAYMENTS` | `demo` | `demo`: paid routes are free and simulated. `x402`: real USDC payments |
| `SOLANA_NETWORK` | `mainnet` | `mainnet` or `devnet` |
| `CLUB_PAY_TO` | none | Required with `x402`. The wallet address that receives USDC. Its USDC token account must exist |
| `SOLANA_RPC_URL` | the network's public endpoint | RPC used to simulate, send and confirm payments. Use your own in production |
| `CLUB_TIP_PRICE` | `0.001` | Price of one dance, in USDC |
| `CLUB_COVER_PRICE` | `0.01` | Cover charge, in USDC. `0` opens the door for free |
| `CLUB_FEE_PAYER_KEY` | none | Optional. Path to a Solana keypair JSON file, or a base58 secret key. When set, the server pays network fees for buyers, so they need only USDC |

## Storage

| Variable | Default | Description |
|---|---|---|
| `DATABASE_URL` | none | Postgres connection string. When set, tips, payments and bans are stored in Postgres and migrations run at startup. When unset, everything is kept in memory and lost on restart. In x402 mode, run exactly one instance with the memory store; the server warns about this at startup |
| `CLUB_PAYMENTS_RETENTION_DAYS` | none (keep) | Optional. Delete settled and failed payment records older than this many days (checked hourly). Replay protection does not need them once their blockhash expired; keep them as long as your accounting does. The memory store already forgets payments after 24 hours |

Several server instances can share one database. They also share the live room:
Postgres `LISTEN/NOTIFY` delivers each new tip to every instance's viewers.

## Content

| Variable | Default | Description |
|---|---|---|
| `CLUB_NAME` | `x402 Strip Club` | Name shown in the checkout and discovery documents |
| `CLUB_DANCERS` | `Nyx,Ari,Sable` | Display names of the three dancer slots, comma separated, in slot order. Missing or empty entries keep the default name |
| `CLUB_ASSET_ORIGIN` | `https://three.ws` | Origin that avatars, animation clips and the avatar directory load from. Must send CORS headers |

## Admin

| Variable | Default | Description |
|---|---|---|
| `CLUB_ADMIN_TOKEN` | none | Enables `/api/admin/bans`. Send `Authorization: Bearer <token>`. Use a long random value |
| `CLUB_METRICS_TOKEN` | none | Optional. When set (16+ characters), `/metrics` needs `Authorization: Bearer <token>`; otherwise it is public. Set it when the club is on the internet and Prometheus scrapes it remotely |

## Content-Security-Policy

The server sends a Content-Security-Policy with the club's HTML. Scripts may
come only from the club itself, `CLUB_ASSET_ORIGIN` and the three CDNs that
serve `<model-viewer>`; no inline script and no `eval` (WebAssembly is
allowed for the Draco and Basis decoders). Violations are POSTed by the browser
to `/api/csp-report`, logged once per hour per rule as `CSP violation`, and
counted in `csp_reports_total`.

| Variable | Default | Description |
|---|---|---|
| `CLUB_CSP` | `report-only` | `report-only` sends `Content-Security-Policy-Report-Only` (nothing is blocked, violations are reported) plus an enforced `frame-ancestors`. `enforce` blocks anything outside the policy. `off` sends no policy |
| `CLUB_FRAME_ANCESTORS` | `'self'` | Who may put the club in an iframe: `*`, `none`, or space-separated origins such as `https://blog.example.com` (the club's own origin is always allowed). Enforced in every mode except `off` |

Turn on `enforce` once you have tipped from the browser wallets your visitors
use and the log shows no `CSP violation` lines. If you serve the client from
your own build with extra third-party scripts, add them or keep `report-only`.

## Examples

Demo, the default:

```sh
npm start
```

Real tips on devnet:

```sh
CLUB_PAYMENTS=x402 SOLANA_NETWORK=devnet CLUB_PAY_TO=<your devnet address> npm start
```

Mainnet with Postgres, a sponsored fee payer and a free door:

```sh
CLUB_PAYMENTS=x402 \
SOLANA_NETWORK=mainnet \
CLUB_PAY_TO=<your address> \
SOLANA_RPC_URL=https://<your rpc> \
CLUB_FEE_PAYER_KEY=/run/secrets/fee-payer.json \
CLUB_COVER_PRICE=0 \
DATABASE_URL=postgres://club:secret@db:5432/club \
CLUB_PUBLIC_URL=https://club.example.com \
CLUB_TRUST_PROXY=1 \
npm start
```

## Client settings

The browser reads its settings from `GET /api/club/config` at startup: payment
mode, network, prices, dancers and the asset origin. Nothing payment-related is
baked into the client build, so one build works with any server configuration.
The static demo build has its own built-in settings and always runs in demo mode.

## MCP client (stdio server)

These configure `x402-strip-club-mcp` (`bin/mcp.mjs`), the MCP server you run next
to your AI assistant, not the club server. Details in [MCP server](mcp.md).

| Variable | Default | Description |
|---|---|---|
| `X402_STRIP_CLUB_URL` | `http://localhost:8787` if a club answers there, else `https://three.ws` | The club to talk to (or `--url`) |
| `X402_STRIP_CLUB_KEYPAIR` | none | Agent wallet: path to a Solana CLI keypair JSON. Without a key nothing is paid |
| `SOLANA_PRIVATE_KEY` | none | Alternative: base58 secret key |
| `X402_STRIP_CLUB_MAX_USDC` | `0.01` | Most it pays in one call |
| `X402_STRIP_CLUB_SESSION_MAX_USDC` | `0.05` | Most it pays per session |
| `X402_STRIP_CLUB_RPC_URL` | `SOLANA_RPC_URL`, else public | RPC for the blockhash when paying |
