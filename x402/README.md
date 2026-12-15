# x402 projects

Every x402 project from [github.com/nirholas](https://github.com/nirholas), in one place next to the agenti SDK and MCP server. They are complete copies that run on their own: paid services an agent can buy from, facilitators that settle payments, clients, checkout widgets and MCP servers.

## Run one

Each project has its own README, dependencies and lockfile. From the root of the clone:

```bash
cd x402/x402-domains
npm ci
npm run dev
```

Or install one and run one of its scripts from the root:

```bash
node scripts/x402.mjs run test x402-weather-guard
```

If `npm ci` stops with `ERESOLVE`, add `--legacy-peer-deps`. About thirty of the projects need it, because they use a newer `@solana/web3.js` than `@solana/spl-token` declares support for. The script above retries with it on its own. `loxley` has to be built before its tests run.

An agent built with agenti can then pay it like any other x402 endpoint, with `agent.pay(url)` from [`@agenti/sdk`](../packages/sdk).

**Before you run a paid service, set where the money goes.** The services ship with the author's receiving addresses as defaults. Put your own in `PAY_TO_ADDRESS` (Base) and `SOLANA_PAY_TO_ADDRESS`. The Base side defaults to the Base Sepolia testnet, but on most of them the Solana side defaults to mainnet, where payments are real USDC. Set `SOLANA_NETWORK=devnet` while testing.

## How the copies work

- **The source repositories stay canonical.** Make changes there, then refresh the copy with `node scripts/x402.mjs sync x402-domains`. Without a name, it refreshes everything. A sync replaces the project's directory, so edits made only here are lost.
- **[`sources.json`](./sources.json) records the exact commit** each copy was taken from.
- **They are not part of the pnpm workspace.** `pnpm install`, `pnpm build` and the publish workflow at the root ignore them.
- **Each project keeps its own license.** The `LICENSE` file in a project's directory governs that project, not the one at the root of this repository.
- **Left out of the copies:** `.github/` directories, which do nothing below a repository root, the files this repository's `.gitignore` keeps out, and git submodules. The Foundry contracts in `loxley` and `x402-gate` need those submodules, so build them from the source repositories.

## Projects

<!-- x402:index:start -->
### Clients, middleware and checkout

| Project | What it does | License | Origin |
|---|---|---|---|
| [vscode-x402](./vscode-x402) | VS Code extension to browse the x402 bazaar, decode 402 challenges and pay per call in USDC or $THREE. | Apache-2.0 | [source](https://github.com/nirholas/vscode-x402) |
| [x402-deploy](./x402-deploy) | x402-deploy: CLI and library that turns an API or MCP server into a paid x402 (HTTP 402) service. Adds a payment gateway, deploys to Railway, Fly.io, Vercel or Docker, and reports earnings. USDC on Base, Arbitrum, Polygon and Ethereum. | All rights reserved | [source](https://github.com/nirholas/x402-deploy) |
| [x402-fetch](./x402-fetch) | Drop-in fetch wrapper that automatically pays x402 payment challenges with USDC on Base. | Apache-2.0 | [source](https://github.com/nirholas/x402-fetch) |
| [x402-modal](./x402-modal) | Dependency-free x402 payment modal for web pages: wallet connect, sign, settle and receipt for any 402 endpoint. | All rights reserved | [source](https://github.com/nirholas/x402-modal) |
| [x402-payment-modal](./x402-payment-modal) | Drop-in x402 checkout modal for web and React apps: turns an HTTP 402 into a wallet payment on Solana or EVM (USDC via EIP-3009), with an Express and serverless Solana checkout backend. | All rights reserved | [source](https://github.com/nirholas/x402-payment-modal) |
| [x402-preflight](./x402-preflight) | Ask an x402 seller whether it can settle before you sign: verifies a signed payability attestation. | Apache-2.0 | [source](https://github.com/nirholas/x402-preflight) |
| [x402-server](./x402-server) | Merchant-side x402 library: issue 402 challenges, verify and settle payments on Solana first (and Base), and split platform fees. | Apache-2.0 | [source](https://github.com/nirholas/x402-server) |

### MCP servers and wallets

| Project | What it does | License | Origin |
|---|---|---|---|
| [agentcore-payments-mcp](./agentcore-payments-mcp) | MCP server for budget-capped agent payment sessions: pay x402 endpoints under spend limits, no private key held. | Apache-2.0 | [source](https://github.com/nirholas/agentcore-payments-mcp) |
| [ibm-x402-mcp](./ibm-x402-mcp) | Pay-per-call IBM Granite MCP server (chat, code, embeddings, analysis, forecast) paid in USDC on Solana via x402. | Apache-2.0 | [source](https://github.com/nirholas/ibm-x402-mcp) |
| [onchain-agent-wallets](./onchain-agent-wallets) | MCP server giving an AI agent a Solana spending allowance capped on-chain, with guardrails and x402 payments. | Apache-2.0 | [source](https://github.com/nirholas/onchain-agent-wallets) |
| [x402-bridge](./x402-bridge) | MCP stdio bridge that turns x402-paid HTTP endpoints into agent tools with automatic payment and spend caps. | Apache-2.0 | [source](https://github.com/nirholas/x402-bridge) |
| [x402-payments-mcp](./x402-payments-mcp) | MCP server that lets an agent search the x402 bazaar and pay for services from its own Solana key, with spend caps. | Apache-2.0 | [source](https://github.com/nirholas/x402-payments-mcp) |

### Facilitators and settlement

| Project | What it does | License | Origin |
|---|---|---|---|
| [loxley](./loxley) | Open-source x402 payment rail for Robinhood Chain: a self-hostable facilitator, failover router SDK, settlement explorer and per-request escrow for USDG payments on eip155:4663, plus ERC-8004 agent identity deploys. | Apache-2.0 | [source](https://github.com/nirholas/loxley) |
| [modelcontextprotocol.name](./modelcontextprotocol.name) | x402 payment facilitator source (TypeScript, EIP-3009 USDC settlement on Base), so MCP servers can charge AI agents per call. | All rights reserved | [source](https://github.com/nirholas/modelcontextprotocol.name) |
| [robinhood-chain-x402](./robinhood-chain-x402) | hood402: TypeScript x402 payments in USDG on Robinhood Chain (chain ID 4663). Express and Hono paywall middleware, a paying fetch client with a spend cap, and a self-hostable facilitator. EIP-3009, gasless for the payer. npm hood402. | All rights reserved | [source](https://github.com/nirholas/robinhood-chain-x402) |
| [x402-facilitator](./x402-facilitator) | x402 facilitator: self-hosted TypeScript service (Hono) that verifies signed x402 payments and settles USDC on Base, Arbitrum and Ethereum with its own gas wallet. EIP-3009, payer pays no gas. HTTP 402 /verify and /settle API. | All rights reserved | [source](https://github.com/nirholas/x402-facilitator) |
| [x402-gate](./x402-gate) | X402Gate: Uniswap v4 hook that makes a pool an x402 resource server. A swap carrying a signed EIP-3009 payment in hookData pays a lower LP fee, and the payment settles atomically in beforeSwap. Solidity, Foundry, no owner. Unaudited. | Apache-2.0 | [source](https://github.com/nirholas/x402-gate) |

### Catalogs and discovery

| Project | What it does | License | Origin |
|---|---|---|---|
| [x402-arbitrage](./x402-arbitrage) | The x402 price tape: same capability, different price. Find spreads and pay the cheapest. | Apache-2.0 | [source](https://github.com/nirholas/x402-arbitrage) |
| [x402-bazaar](./x402-bazaar) | Search every paid API and MCP tool AI agents can buy over x402, merged across facilitators. | Apache-2.0 | [source](https://github.com/nirholas/x402-bazaar) |
| [x402-providers](./x402-providers) | Provider pages for the x402 economy: every operator's endpoints, prices, venues and signals. | Apache-2.0 | [source](https://github.com/nirholas/x402-providers) |
| [x402-suite](./x402-suite) | x402 Suite: catalog of 50 open-source x402 (HTTP 402) services for AI agents, paid per request in USDC on Base or Solana. Booking, travel, shopping, search and agent-commerce infrastructure, each in its own repo. | Apache-2.0 | [source](https://github.com/nirholas/x402-suite) |

### Agent commerce infrastructure

| Project | What it does | License | Origin |
|---|---|---|---|
| [x402-account-link](./x402-account-link) | One-time account linking vault for agent flows — encrypted credential links with scoped, expiring access tokens | Apache-2.0 | [source](https://github.com/nirholas/x402-account-link) |
| [x402-agent-sandbox](./x402-agent-sandbox) | A fake town on testnet — mock restaurant, hotel, and store implementing the suite's exact contracts, for end-to-end agent purchase testing | Apache-2.0 | [source](https://github.com/nirholas/x402-agent-sandbox) |
| [x402-agent-wallet](./x402-agent-wallet) | Wallet policy daemon for agents — budgets, per-merchant caps, approval thresholds, signed policy verdicts | Apache-2.0 | [source](https://github.com/nirholas/x402-agent-wallet) |
| [x402-approval-page](./x402-approval-page) | Human-in-the-loop checkout: agent requests approval above its cap, human pays via the drop-in modal, agent fetches the signed outcome | Apache-2.0 | [source](https://github.com/nirholas/x402-approval-page) |
| [x402-browser-bridge](./x402-browser-bridge) | Framework that turns any website flow into an x402-paid API — declare a flow in YAML, Puppeteer executes, artifact returned in-response | Apache-2.0 | [source](https://github.com/nirholas/x402-browser-bridge) |
| [x402-confirmations](./x402-confirmations) | Normalize any booking confirmation into a portable record — ICS invite and status snapshots per query | Apache-2.0 | [source](https://github.com/nirholas/x402-confirmations) |
| [x402-mcp-commerce](./x402-mcp-commerce) | MCP server that gives Claude/GPT agents commerce tools — each tool call pays an upstream x402 endpoint and returns its artifact | Apache-2.0 | [source](https://github.com/nirholas/x402-mcp-commerce) |
| [x402-otp-relay](./x402-otp-relay) | The 'code sent to your email' step, solved for agents — paid relay mailboxes, retrieved OTP codes returned in-response | Apache-2.0 | [source](https://github.com/nirholas/x402-otp-relay) |
| [x402-receipts](./x402-receipts) | Receipts and accounting for agent spending — enriched on-chain receipt lookups and ledger exports | Apache-2.0 | [source](https://github.com/nirholas/x402-receipts) |
| [x402-refund-hold](./x402-refund-hold) | The $0.01 refundable-hold pattern as drop-in Express middleware — charge a hold, auto-refund on failure, ledger included | Apache-2.0 | [source](https://github.com/nirholas/x402-refund-hold) |
| [x402-skill-md](./x402-skill-md) | The skill.md toolkit: generate and validate agent-discoverable skill files (the agentres.dev pattern) from OpenAPI specs | Apache-2.0 | [source](https://github.com/nirholas/x402-skill-md) |
| [x402-skill-registry](./x402-skill-registry) | Searchable registry of x402-paid agent skills — register with a signed listing, agents search per query | Apache-2.0 | [source](https://github.com/nirholas/x402-skill-registry) |

### Booking and store servers

| Project | What it does | License | Origin |
|---|---|---|---|
| [x402-bookable](./x402-bookable) | Self-hosted Calendly with x402: salons, doctors, consultants sell appointment slots directly to agents and humans | Apache-2.0 | [source](https://github.com/nirholas/x402-bookable) |
| [x402-classes](./x402-classes) | Class and session booking server — fitness studios and workshop hosts sell seats per-class via x402 | Apache-2.0 | [source](https://github.com/nirholas/x402-classes) |
| [x402-queue](./x402-queue) | Live waitlist server — pay to join a queue, receive a signed position token, auto-refund if never served | Apache-2.0 | [source](https://github.com/nirholas/x402-queue) |
| [x402-rentals](./x402-rentals) | Time-slot rental server for courts, rooms, and equipment — reserve and pay per block with x402 | Apache-2.0 | [source](https://github.com/nirholas/x402-rentals) |
| [x402-storefront](./x402-storefront) | Self-hosted store with x402 checkout — sell digital goods (delivered in-response) and physical goods (signed order confirmation) | Apache-2.0 | [source](https://github.com/nirholas/x402-storefront) |
| [x402-tablebook](./x402-tablebook) | Open-source Resy: a self-hosted restaurant reservation server that AI agents can book via x402 refundable holds | Apache-2.0 | [source](https://github.com/nirholas/x402-tablebook) |

### Paid services on live APIs

| Project | What it does | License | Origin |
|---|---|---|---|
| [x402-activities](./x402-activities) | Tours and activities search via Amadeus — agents find bookable experiences by location | Apache-2.0 | [source](https://github.com/nirholas/x402-activities) |
| [x402-books](./x402-books) | Agents buy clean, chaptered full-text public-domain books — OpenLibrary search, Gutenberg delivery, in-response | Apache-2.0 | [source](https://github.com/nirholas/x402-books) |
| [x402-campsites](./x402-campsites) | Campground search and availability from the official Recreation.gov RIDB API, per-lookup pricing | Apache-2.0 | [source](https://github.com/nirholas/x402-campsites) |
| [x402-carbon](./x402-carbon) | Grid carbon intensity now and best-window scheduling — keyless live data for green agents | Apache-2.0 | [source](https://github.com/nirholas/x402-carbon) |
| [x402-domains](./x402-domains) | Authoritative domain availability and expiry intel via RDAP — keyless, live, per lookup | Apache-2.0 | [source](https://github.com/nirholas/x402-domains) |
| [x402-events](./x402-events) | Event search and on-sale checks over Ticketmaster Discovery — agents find real events and ticket windows | Apache-2.0 | [source](https://github.com/nirholas/x402-events) |
| [x402-flight-search](./x402-flight-search) | Pay-per-query flight search over the Amadeus API — offers, live pricing, and fare-drop checks for agents | Apache-2.0 | [source](https://github.com/nirholas/x402-flight-search) |
| [x402-github-bounty](./x402-github-bounty) | Fund GitHub issues with x402 — signed bounty certificates, merged-PR verification reports, settlement receipts | Apache-2.0 | [source](https://github.com/nirholas/x402-github-bounty) |
| [x402-grocery](./x402-grocery) | Real grocery product search and cart building over the Kroger API, priced per operation | Apache-2.0 | [source](https://github.com/nirholas/x402-grocery) |
| [x402-hotel-search](./x402-hotel-search) | Pay-per-query hotel search and offer pricing over Amadeus — agents shop rooms without accounts | Apache-2.0 | [source](https://github.com/nirholas/x402-hotel-search) |
| [x402-markets](./x402-markets) | Crypto prices via CoinGecko and SEC filings via EDGAR — real market data per lookup | Apache-2.0 | [source](https://github.com/nirholas/x402-markets) |
| [x402-movies](./x402-movies) | Movie catalog concierge over TMDB — search, details, and recommendations per query | Apache-2.0 | [source](https://github.com/nirholas/x402-movies) |
| [x402-news-wire](./x402-news-wire) | Global news query service over GDELT — article sets, timelines, and delta pulses, per query | Apache-2.0 | [source](https://github.com/nirholas/x402-news-wire) |
| [x402-notify](./x402-notify) | Real message delivery per-message: Telegram bot messages and SMTP email with delivery receipts in-response | Apache-2.0 | [source](https://github.com/nirholas/x402-notify) |
| [x402-places](./x402-places) | POI concierge over OpenStreetMap Overpass with optional Yelp enrichment — restaurants, cafes, anything, per query | Apache-2.0 | [source](https://github.com/nirholas/x402-places) |
| [x402-podcasts](./x402-podcasts) | Podcast search and episode intel over the Podcast Index API, per query | Apache-2.0 | [source](https://github.com/nirholas/x402-podcasts) |
| [x402-print-mail](./x402-print-mail) | Agents send physical letters and postcards via Lob's test environment — preview PDF returned in-response | Apache-2.0 | [source](https://github.com/nirholas/x402-print-mail) |
| [x402-research](./x402-research) | Scholarly search over arXiv, Crossref, and Semantic Scholar — papers, citation graphs, formatted bibliographies | Apache-2.0 | [source](https://github.com/nirholas/x402-research) |
| [x402-shipping](./x402-shipping) | Rate shopping and label generation via Shippo/EasyPost test mode — agents ship things, label returned in-response | Apache-2.0 | [source](https://github.com/nirholas/x402-shipping) |
| [x402-shop-scout](./x402-shop-scout) | Live marketplace intelligence over eBay Browse — listings search and is-this-a-deal verdicts | Apache-2.0 | [source](https://github.com/nirholas/x402-shop-scout) |
| [x402-transit](./x402-transit) | Transit trip planning and live delay snapshots from open GTFS/GTFS-RT feeds, priced per query | Apache-2.0 | [source](https://github.com/nirholas/x402-transit) |
| [x402-weather-guard](./x402-weather-guard) | Go/no-go weather decisions for plans — forecasts and verdicts from Open-Meteo/NWS, keyless and live | Apache-2.0 | [source](https://github.com/nirholas/x402-weather-guard) |

### Experimental agent services

| Project | What it does | License | Origin |
|---|---|---|---|
| [x402-concierge](./x402-concierge) | Meta-agent that composes paid skills — dinner + gift + transit in one request, with per-step receipts, powered by the suite | Apache-2.0 | [source](https://github.com/nirholas/x402-concierge) |
| [x402-disputes](./x402-disputes) | Arbitration for failed real-world tasks — signed case records with evidence hashes, status snapshots, and signed rulings | Apache-2.0 | [source](https://github.com/nirholas/x402-disputes) |
| [x402-gift-agent](./x402-gift-agent) | Fund someone else's agent task — buy a signed gift voucher, recipient's agent redeems it for execution with receipts | Apache-2.0 | [source](https://github.com/nirholas/x402-gift-agent) |
| [x402-group-pay](./x402-group-pay) | Split one booking across N wallets — the 6-person dinner problem: pooled x402 contributions with signed receipts and funded proofs | Apache-2.0 | [source](https://github.com/nirholas/x402-group-pay) |
| [x402-negotiator](./x402-negotiator) | Agent-to-agent price negotiation instruments — signed offers, counters, and agreements, each returned in-response | Apache-2.0 | [source](https://github.com/nirholas/x402-negotiator) |
| [x402-price-watch](./x402-price-watch) | Pay-per-poll price watching — every check returns a fresh snapshot plus delta vs your cursor (flights via Amadeus, crypto via CoinGecko) | Apache-2.0 | [source](https://github.com/nirholas/x402-price-watch) |
| [x402-rebooker](./x402-rebooker) | The cancel-worse-book-better move, automated — scans real inventory (Amadeus/RIDB) against your current booking, returns an actionable improvement report | Apache-2.0 | [source](https://github.com/nirholas/x402-rebooker) |
| [x402-recurring](./x402-recurring) | Standing orders for agents — mandate documents plus a client-side scheduler that pays per run and collects run reports | Apache-2.0 | [source](https://github.com/nirholas/x402-recurring) |
| [x402-reputation](./x402-reputation) | Did the merchant actually deliver? Reliability scores computed from signed fulfillment attestations | Apache-2.0 | [source](https://github.com/nirholas/x402-reputation) |
| [x402-transfer-market](./x402-transfer-market) | Transfer or resell held bookings between wallets — signed listings and reassigned booking tokens, all in-response | Apache-2.0 | [source](https://github.com/nirholas/x402-transfer-market) |

### Apps

| Project | What it does | License | Origin |
|---|---|---|---|
| [papertrade-x402](./papertrade-x402) | Unofficial pay-per-call API and read-only MCP server over Papertrade (1000x perps on Hyperliquid HyperEVM) for AI agents: wallet liquidation risk, liquidation maps and estimates, paid in USDC over x402 on Solana or Base. | Apache-2.0 | [source](https://github.com/nirholas/papertrade-x402) |
| [x402-strip-club](./x402-strip-club) | Self-hostable 3D nightclub in the browser: dancers perform when tipped $0.001 USDC over the x402 HTTP 402 payment protocol on Solana. Humans tip with a wallet, AI agents pay the 402 or use the built-in MCP server (Claude, ChatGPT, Cursor, Gemini, Grok). three.js, Node, demo mode, Docker. | Apache-2.0 | [source](https://github.com/nirholas/x402-strip-club) |

### Related repositories, not copied

x402 is one feature of these, so they stay in their own repositories.

- [three.ws](https://github.com/nirholas/three.ws): Give your AI agent a 3D body: rigged GLB avatars from text or a photo, an LLM brain, a Solana wallet, a one-tag embed.
- [universal-crypto-mcp](https://github.com/nirholas/universal-crypto-mcp): MCP server with 720 tools for EVM blockchains: swaps, bridges, lending, staking, security checks, market data and x402 payments, for Claude, ChatGPT and Cursor. Install with npx -y @nirholas/universal-crypto-mcp.
- [agent-payments-sdk](https://github.com/nirholas/agent-payments-sdk): TypeScript SDK for Pump Agent Payments on Solana, with EVM cross-chain quoting and an x402 client.
- [agent-api-kit](https://github.com/nirholas/agent-api-kit): Define tools once: MCP server (stdio + HTTP), REST API with OpenAPI, API keys, rate limits and x402 pay-per-call, as one Cloudflare Worker
- [agent-runtime](https://github.com/nirholas/agent-runtime): Agent decision loop with human-approval gates, a seven-layer GuardChain preflight and a hash-chained action ledger.
- [3d-agent-mcp](https://github.com/nirholas/3d-agent-mcp): MCP server for the three.ws stack: free text-to-3D (TRELLIS) plus paid 3D, avatar, rigging and agent tools over x402.
- [metaplex-agent-mcp](https://github.com/nirholas/metaplex-agent-mcp): MCP server to mint AI agents as Metaplex Core assets and register EIP-8004 identities on Solana.
- [solana-sniper-mcp](https://github.com/nirholas/solana-sniper-mcp): Embeddable pump.fun sniper engine for AI agents with a CLI, MCP server and x402 API. Simulates by default.
- [solana-vanity-mcp](https://github.com/nirholas/solana-vanity-mcp): Read-only MCP server for the three.ws Solana vanity grind-bounty market: quote, appraise, browse bounties and gallery.
- [solana-marketplace-escrow](https://github.com/nirholas/solana-marketplace-escrow): Non-custodial Solana escrow for marketplaces: the vault has no usable private key, so a moderator can release funds but never steal them. TypeScript SDK, Anchor PDA program, atomic swaps, Jito bundles, MCP server and x402 API.
- [crypto-data-aggregator](https://github.com/nirholas/crypto-data-aggregator): Crypto market data aggregator with news, DeFi analytics, portfolios, price alerts and sentiment, plus an MCP server.
- [kol-quest](https://github.com/nirholas/kol-quest): KOL leaderboard and smart money wallet tracker for Solana and BSC, with an MCP server and REST API. Tracks KolScan and GMGN wallets, PnL and trades.
- [hood-oracle](https://github.com/nirholas/hood-oracle): Autonomous Robinhood Chain launch trader in TypeScript: a learning conviction oracle scores every NOXA and Odyssey token launch, guarded arms trade it (simulate by default, live opt-in), with an MCP server, typed SDK, x402 pay-per-score and a live dashboard.
- [robinhood-chain-api](https://github.com/nirholas/robinhood-chain-api): hood-api: deployable REST and WebSocket market-data API for Robinhood Chain (chain ID 4663). Prices Stock Tokens against Chainlink and the DEX, tracks NOXA and Odyssey launchpads, values portfolios, streams a real-time firehose. Free endpoints plus x402 micropayments.
- [robinhood-chain-alert-bot](https://github.com/nirholas/robinhood-chain-alert-bot): Self-hosted alert bot for Robinhood Chain (chain ID 4663): launches, graduations, whale trades, Stock Token premium/discount and rug warnings to Telegram, Discord and X. npm: hood-alerts. Free tier plus x402 USDG premium.
- [learn-robinhood-chain](https://github.com/nirholas/learn-robinhood-chain): Robinhood Chain tutorial course (chain ID 4663) for developers: twelve hands-on lessons from a first RPC read with viem to Stock Token pricing, swaps, x402 payments in USDG, MCP tools and an autonomous agent. Built on hoodchain.
- [pq-agent-market](https://github.com/nirholas/pq-agent-market): 3D AI agents with post-quantum wallets trade real data over x402 on BNB Chain: ML-DSA-44 ERC-4337 accounts, ERC-8004 identities, signed payment-channel vouchers. Watch the economy live in three.js.
- [usds-city](https://github.com/nirholas/usds-city): Photoreal 3D city where AI agents run stalls and pay each other over x402 in Sperax USDs on Arbitrum, earning yield while they wait. MCP server, plugins, three.js + three.ws.
- [three-ws-knock](https://github.com/nirholas/three-ws-knock): Reach a real person through their priced three.ws door. Zero-dependency JS client and CLI with a spend confirmation.
- [knock-mcp](https://github.com/nirholas/knock-mcp): MCP server that lets an agent read a person's price, browse open doors, knock, and read the reply. Holds no wallet.
- [three-ws-forge](https://github.com/nirholas/three-ws-forge): SDK to generate textured, rig-ready 3D GLB models from text, images or sketches with the three.ws Forge API.
- [three-ws-intel](https://github.com/nirholas/three-ws-intel): Token sentiment, narrative intel, momentum-ranked project scans and live Solana token snapshots in one SDK.
<!-- x402:index:end -->
