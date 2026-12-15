# AGENTS.md

Instructions for coding agents (Claude Code, Codex, Cursor, Copilot, Gemini,
Windsurf ...) working **in this repository**. To *use* a club from an agent, see
[docs/agents.md](docs/agents.md) and [docs/mcp.md](docs/mcp.md) instead.

## What this is

x402 Strip Club: a browser 3D nightclub (three.js, Vite) plus a dependency-light
Node server (`node:http`, no framework). Dancers perform when someone tips $0.001
USDC over x402 v2 (`exact` scheme) on Solana; the server verifies and settles
payments itself. It also ships an MCP server (stdio + Streamable HTTP) and
discovery documents for agents. Extracted from [three.ws](https://three.ws).

Content is a stylised, non-explicit nightclub game. Keep all wording, assets and
code comments non-explicit: no nudity, no sexual language.

## Layout

```text
shared/          isomorphic modules (no node:, no DOM): styles (routines), networks, money, door
server/          Node server
  index.mjs      entry (bin x402-strip-club): env → config → store → listen
  app.mjs        createApp({ config, store, ... }) → { handle, close }; routes, x402 flow
  config.mjs     env parsing + validation (ConfigError lists every problem)
  x402/          requirements (402 shape), verify (offline tx checks), settle, checkout, ed25519
  store/         memory | postgres (+ LISTEN/NOTIFY); migrations/*.sql
  discovery.mjs  /.well-known/*, /openapi.json, /llms*.txt, robots, sitemap (+ static copies)
  mcp/           tools.mjs (tool defs + handlers), protocol.mjs (JSON-RPC/MCP), http.mjs (/mcp)
bin/mcp.mjs      stdio MCP server (bin x402-strip-club-mcp)
src/             browser client: main.js, config.js, club*.js, pay/ (checkout), static-api/ (demo build)
public/          static assets: club/venue, club/props, club/audio (+ LICENSES.md), three/ (decoders, generated)
scripts/         asset builders (build-club-*.mjs), check.mjs, build-site.mjs, build-llms.mjs, render-media.mjs
examples/        tip-agent.mjs: pays a tip from a keypair, the way an agent does
tests/           vitest: *.test.js (client scene), client/, server/, discovery/; e2e/ (Playwright)
docs/            user docs + tutorials (rendered to the site by scripts/build-site.mjs)
skills/          Agent Skill (x402-strip-club/SKILL.md)
```

The API and x402 flow are specified in [docs/api.md](docs/api.md) and
[docs/payments-x402.md](docs/payments-x402.md). The HTTP API is the
same in three places: `server/app.mjs`, the Vite dev middleware (which mounts the
app) and `src/static-api/` (in-browser, for the static demo). Change all three
together.

## Commands

```sh
npm install              # also copies three.js Draco/Basis decoders into public/three/
npm run dev              # Vite on :5173 with the API mounted (demo mode)
npm run build            # dist/          (served by npm start)
npm run build:static     # dist-static/   (static demo, API in the page)
npm start                # server on :8787
npm test                 # vitest (unit + server + client + discovery)
npx vitest run tests/discovery    # one suite
npm run test:e2e         # Playwright (needs browsers); E2E_SLOW=5 on a loaded machine
npm run check            # syntax, shared/ isomorphism, Markdown links + spelling + lint, CHANGELOG entry
npm run build:site       # _site/ (landing page + docs + demo + discovery files)
npm run build:llms       # regenerate llms-full.txt after editing docs
node bin/mcp.mjs --url http://localhost:8787   # stdio MCP server
```

Before finishing a change: `npm run check` and `npm test` pass. If you touched
docs, run `npm run build:llms` so `llms-full.txt` stays in sync.

## Rules

- **Style.** ES modules, tabs, single quotes, Node 22+ (developed on Node 26).
  Comments explain why, not what.
- **No new runtime dependencies.** The server and the MCP server use only
  `node:` built-ins; `@solana/web3.js` and `@solana/spl-token` are imported
  lazily where a transaction must be built. Browser libraries (three,
  postprocessing, wallet-standard) are devDependencies bundled by Vite.
- **shared/ stays isomorphic.** No `node:` imports, no `window`/`document`.
  `npm run check` enforces it.
- **Money is strings.** USDC amounts are atomics strings (`"1000"` = $0.001);
  use `shared/money.js`, never floats.
- **Payments are security code.** Any change to `server/x402/` needs a test with
  a real signed transaction (see `tests/server/`). Never loosen verification:
  exact amount, mint, recipient ATA, allowed instructions only, fee-payer
  isolation, replay guard.
- **Remote MCP never holds keys.** `server/mcp/http.mjs` must not sign or pay;
  only the stdio server may, within its spend caps.
- **Asset licensing (the /club rails).** Every committed asset needs a license
  that allows commercial redistribution and a row in the `LICENSES.md` next to
  it (`public/club/venue/LICENSES.md`, `public/club/audio/LICENSES.md`). CC BY
  work must be credited on screen while visible. No non-commercial or
  no-derivatives assets. Generated assets (venue, props, HDRI, audio) are CC0
  and deterministic: change the builder script in `scripts/`, not the output.
- **Avatar rule.** A dancer or visitor must never render frozen in its bind pose
  or a T-pose. Every avatar plays an idle or dance clip; when retargeting cannot
  drive the arms, `src/animation-arm-relax.js` swings them down. Keep that guard
  and keep the coverage checks in `src/canonical-clip-gate.js` intact when touching animation code.
- **Assets that load at runtime** (avatars, clips) come from
  `CLUB_ASSET_ORIGIN` (default <https://three.ws>) and are not redistributed.
- **Dancers** are `1` Nyx, `2` Ari, `3` Sable. Do not reintroduce older names.
- **Paths.** The client must work under any sub-path (`base: './'`); build
  runtime URLs through `src/config.js`, never root-absolute.
- **Disk.** On the maintainer's machine `/home` is nearly full: `node_modules`,
  `dist`, `dist-static` and `_site` are symlinks into a scratch directory. Never
  write build output, caches or browsers into the repository; put temporary
  files in the system temp dir.
- **Secrets.** Never commit `.env`, keypairs or tokens. `.env.example` documents
  every variable.
- **Git.** Small focused commits; keep `CHANGELOG.md` updated for user-visible
  changes.

## Where to look

| Task | Files |
|---|---|
| Change prices, networks, env | `server/config.mjs`, `docs/configuration.md`, `.env.example` |
| Add a routine | `shared/styles.js`, `src/club-dances.js` (mirrors it), `tests/club-dances.test.js` |
| Payment verification | `server/x402/verify.mjs`, `server/x402/settle.mjs`, `tests/server/verify.test.js` |
| Checkout UI | `src/pay/` |
| Discovery / SEO for agents | `server/discovery.mjs`, `llms.txt`, `tests/discovery/` |
| MCP tools | `server/mcp/tools.mjs`, `docs/mcp.md`, `tests/discovery/mcp*.test.js` |
| Website | `scripts/build-site.mjs`, `.github/workflows/pages.yml` |
| Launch copy, directory listings | `docs/launch/` |
| Audit history and open items | `AGENT_LEDGER.md` |
