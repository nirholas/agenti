# Architecture

<!-- description: How x402 Strip Club fits together: the three.js client, the checkout, the Node server, the x402 payment pipeline, stores and the live room. -->

```text
                 ┌──────────────────────────── browser ─────────────────────────────┐
                 │ index.html → src/main.js                                          │
                 │   config.js      GET /api/club/config, asset URLs                 │
                 │   pay/           window.X402.pay: wallet, sign, PAYMENT-SIGNATURE │
                 │   club-entrance  alley, gallery, bouncer, minimap (three.js)      │
                 │   club-gate      the door: cover payment, pass cache              │
                 │   club.js        stage, dancers, tips, feed, leaderboard, audio   │
                 └───────────────┬─────────────────────────────▲─────────────────────┘
                                 │ HTTP                        │ SSE /api/club/tips/stream
                 ┌───────────────▼─────────────────────────────┴─────────────────────┐
                 │ server/ (node:http)                                                │
                 │   routes      config, tips, leaderboard, presence, discovery      │
                 │   x402        requirements → verify → simulate → send → confirm   │
                 │   store       memory | postgres (+ LISTEN/NOTIFY for the room)    │
                 └───────────────┬─────────────────────────────┬─────────────────────┘
                                 │ JSON-RPC                    │ SQL
                              Solana                        Postgres
```

## Client

The client is plain ES modules built by Vite. `src/main.js` loads the runtime
configuration, installs the checkout, then imports the three scene modules in
order.

| Module | Role |
|---|---|
| `src/club-entrance.js` | The walk-in: venue loading, third-person movement, camera, joystick, minimap, venue credits |
| `src/club-bouncer.js`, `src/club-queue.js` | The bouncer and the queue outside the door |
| `src/club-gate.js` | The door card: pays the cover through `X402.pay`, caches the pass for the night |
| `src/club.js` | The club: stage, three pole stations, dancers walking out from backstage, tipping, the live feed, the leaderboard, presence, reactions |
| `src/club-audio.js` | Web Audio: ambience, per-routine loops with crossfades |
| `src/club-money.js`, `src/club-crowd.js`, `src/club-floor-crowd.js` | Flying bills, the crowd, cheering |
| `src/animation-*.js`, `src/glb-canonicalize.js` | Load any humanoid GLB, normalise its rig and retarget the shared clip library onto it |
| `src/club-perf.js`, `src/shared/frame-governor.js` | Performance tiers: lowers resolution and effects on slow devices |
| `src/pay/` | The checkout |
| `src/static-api/` | The API implemented in the browser, for the static demo |

### Asset loading

Local assets (venues, props, audio, decoders) are served with the client.
Avatars and animation clips come from `CLUB_ASSET_ORIGIN`, three.ws by default,
which serves them with open CORS. `src/config.js` maps both kinds of path, so the
client also works under a sub-path such as `/x402-strip-club/demo/`.

### The checkout

`window.X402.pay()` is the only way the client spends money. In demo mode it
calls the route directly. In x402 mode it reads the `402`, finds a Solana wallet
(Wallet Standard first, then injected Phantom, Solflare and Backpack), asks the
server to prepare the transfer, has the wallet sign it, and repeats the request
with the signed payment. The modal lives in a shadow root so the club's styles
cannot break it.

Once a signed payment has been sent, it is never replaced by a new one until the
server reports a final failure: a timeout, a dropped connection,
`settlement_timeout` or `replayed` ("already being settled") offer **Check
again**, which repeats the request with the same `PAYMENT-SIGNATURE`. `X402.pay()`
rejects with `busy` while another checkout is open and with `wrong_network` when
the wallet is on another network. It reports "Paid" only when the server returns
a `PAYMENT-RESPONSE` receipt; otherwise the result is
`{ success: true, charged: false, transaction: null }`.

## Server

`server/index.mjs` reads the configuration, opens the store and starts an HTTP
server. `server/app.mjs` builds the request handler and can also be mounted as
middleware, which is how `npm run dev` serves the API from Vite.

### Payments

The payment pipeline is a sequence of small steps, each testable alone:

1. **Requirements**: the `402` body for a route, from the configured price, network and recipient.
2. **Decode**: the `PAYMENT-SIGNATURE` header into a payload and a transaction.
3. **Verify**: offline checks of instructions, amounts, accounts and signatures.
4. **Reserve**: the transaction signature is claimed in the store, so a replay or a concurrent duplicate fails.
5. **Settle**: simulate, send, re-send, confirm.
6. **Fulfil**: run the route (ticket or pass), record the tip, publish it to the room.

Solana is reached through a small adapter (`getLatestBlockhash`, `simulate`,
`sendRaw`, `getSignatureStatuses`, `getBlockHeight`), so tests swap in a fake and
run offline with real signed transactions.

### Stores

The memory store and the Postgres store implement the same interface and run the
same test suite. The Postgres store publishes each new tip with `NOTIFY`, and
every instance `LISTEN`s, so viewers connected to different instances see the
same room.

### The live room

`/api/club/tips/stream` keeps one Server-Sent Events connection per viewer. A tip
is pushed to every connection the moment it is recorded. Presence counts come
from heartbeats every 15 seconds.

### Agents: MCP and discovery

`server/mcp/` is a Model Context Protocol server written without an SDK:
`tools.mjs` defines the tools and talks to a club over plain HTTP,
`protocol.mjs` is the JSON-RPC 2.0 dispatcher, and `http.mjs` is the stateless
Streamable HTTP transport the app mounts at `/mcp`. `bin/mcp.mjs` runs the same
tools over stdio and is the only place that can pay (from an agent key, within
spend caps). Inside the server, the tools reach the API over the loopback
address of the incoming socket, so the `Host` header never decides where the
server sends requests.

`server/discovery.mjs` builds `/.well-known/x402`, `/openapi.json`, `/llms.txt`,
`/llms-full.txt`, the MCP server card, the A2A agent card, `security.txt`,
`robots.txt` and `sitemap.xml` from the live configuration, and the static
copies the website ships. See [MCP server](mcp.md) and [AI agents](agents.md).

## Shared code

`shared/` holds code used by both the server and the browser: the routines
(`styles.js`), networks and USDC mints (`networks.js`), USDC amount maths
(`money.js`) and door tiers (`door.js`). It must stay free of Node and DOM APIs;
`npm run check` enforces that.

## Static demo

`npm run build:static` builds with `CLUB_STATIC=1`. `src/static-api/` then
intercepts `fetch` and `EventSource` for `/api/*` and answers from the browser
using `shared/`. Tabs on the same origin share one room through
`BroadcastChannel('x402-strip-club')`, and tips persist in `localStorage`.

## Lite mode

Devices without WebGL 2 get `src/club-lite.js`, a 2D version of the club that
uses the same API, checkout and live feed. Add `?lite` to any URL to force it.
