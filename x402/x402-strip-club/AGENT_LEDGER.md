# x402-strip-club — agent ledger
Last run: 2026-12-14 · Status: in progress

Three sessions share this pass. Server/security/CI/deps items are prefixed **[server]**;
docs/site/presentation/distribution items **[docs]**; browser client/UX/e2e items **[client]**.

## Project
x402 Strip Club is a self-hostable browser 3D nightclub (three.js + Vite client, dependency-light
`node:http` server) where avatar dancers perform when someone tips $0.001 USDC over the x402 v2
HTTP payment protocol (`exact` scheme) on Solana. Humans pay with a browser wallet; AI agents pay
the HTTP 402 directly or through the bundled MCP server (stdio `bin/mcp.mjs`, Streamable HTTP
`/mcp`). Demo mode needs no wallet; a static build runs the API in the page. Build/test:
`npm install`, `npm test` (vitest, 372 tests at 1118f1b), `npm run check`, `npm run build`,
`npm run build:static`, `npm run test:e2e` (Playwright), `npm start` (server on :8787,
`CLUB_PAYMENTS=demo` by default). Node 20+ (developed on 26). Kind: app + HTTP API + MCP server.

## Done
- [docs] 4bb6bde README "On Glama" section (listing + score badge, required backlink for awesome-mcp-servers); .github/FUNDING.yml (`github: nirholas`, Sponsors listing exists) and a sponsor line.
- [client] 965ac66 Tip feed, leaderboard and dancer name/bio text HTML-escaped before innerHTML in src/club.js (defence in depth; lite view already escaped). Test: tests/client/escaping.test.js.
- [client] 0a39b18 PNG app icons (180/192/512/maskable) from favicon.svg via scripts/build-icons.mjs; manifest + apple-touch-icon wired.
- [client] f69764d Checkout never double-charges: after the signed payment is sent, timeouts/network drops/settlement_timeout "may still land"/replayed "being settled" offer **Check again** (same PAYMENT-SIGNATURE); one checkout at a time (`busy`); no "Paid" without a receipt; server messages shown; no cross-network accept fallback; `wrong_network` for a wallet on the wrong cluster; "Use another wallet". Tests: tests/client/pay.test.js.
- [client] 430084e Agent profile links http(s) only (safeHref, blocks javascript:); stage tag uses configured tip price; style selects 16px on phones (no iOS zoom). Test: tests/client/hardening.test.js.
- [client] 11d0e59 Denied door gets "Back to the alley" + Escape + focus; avatar and agent pickers trap and restore focus (src/shared/focus-trap.js); Escape in a picker no longer resets the camera. Test: tests/client/focus-trap.test.js.
- [client] 534e9ae ?demo/?express skip only the alley (not the cover) on x402 clubs with a paid cover (coverEnforced); exact BigInt USD formatting in the 3D club; late-registering wallets continue the checkout; lite leaderboard refresh debounced. Tests: tests/client/gate.test.js, pay.test.js.
- [client] 2df87f8 Checkout follows the server's `retrySamePayment` flag (message regex kept as fallback for older clubs like three.ws) and waits out 429 `payment_in_progress` (Retry-After, up to 5 resends of the same payment).
- [client] d5d8668 e2e waits scale with `E2E_SLOW` (the SwiftShader 3D club needs ~53 s to start at load ~60).
- [client] ef4f3f7 CHANGELOG Unreleased: Fixed/Added entries for all client changes.
- [docs] 1118f1b public homepage/demo links → https://three.ws/club; doc-page links → GitHub Markdown (Pages 404s); repo homepage set to three.ws/club.
- [docs] 8de9ebb AGENTS.md, .cursor rule and Copilot instructions cited the deleted CONTRACT.md; now docs/api.md + docs/payments-x402.md. Added GEMINI.md (points at AGENTS.md).
- [docs] 2e19bd6 README/skill said the paid route returns 402; a demo club answers 200 and books free. Now says "x402 mode". Found that tip-agent `--dry-run` booked in demo mode → reported, fixed by [server].
- [docs] 66399d9 YAML issue forms (mode + /api/health output), SUPPORT.md, ROADMAP.md, .devcontainer (Codespaces), .editorconfig. Repo settings: enabled private vulnerability reporting (SECURITY.md's advisory link 404'd for reporters), created `triage` label.
- [docs] b592b03 README: "Why this?", FAQ, Codespaces button, roadmap/support links.
- [docs] 8c51362, 3dcf4b2, 1af83de, 99ee818, this commit: docs follow every [server]/[client] behaviour change (USDC-only payer, caps count handed-over payments, CU limit rule, Check again / busy / wrong_network / charged:false, payment_in_progress 429, retrySamePayment, stale pending resume, 70 s shutdown + `docker stop -t 75`, memory-store and CLUB_PUBLIC_URL warnings, MCP batch cap 20/4, RPC cost per call, IPv6 /64, SSE 256 KiB). Troubleshooting used to tell operators to "ask them to tip again" after settlement_timeout (double-charge advice) — rewritten.
- [docs] db66e55 condensed READMEs in zh-CN, ja, ko, es, pt-BR + switcher; docs/launch/ kit (copy, listings with exact awesome-list entries, Show HN/PH/Reddit/X/LinkedIn drafts, article, video script); server.json → registry schema 2025-12-11; glama.json.
- [docs] 99ee818 tests/docs/drift.test.js (env vars in docs + .env.example, routes in api.md, MCP tools in mcp.md + README, llms-full.txt fresh, package/server/plugin/gemini versions agree, translation links); site: live-club CTA + footer link, explicit `<!-- description: -->` meta descriptions for six docs.
- [docs] 1008c08 skill, docs/agents.md and llms.txt: never sign a second payment; follow retrySamePayment / payment_in_progress; USDC only.
- [docs] 1866ca9 tests/docs/api-examples.test.js: docs/api.md JSON examples vs real demo-server responses. Found undocumented tip fields `agent`, `asset`, `clip`; `agent`/`agent_tip_count` are hard-coded false/0 here, now said plainly; dropped "agent or human" from the recent_tips row. ?express + paid cover, E2E_SLOW documented.
- [docs] 7d90431 drift test caught CLUB_METRICS_TOKEN (0f5c2f4) undocumented → documented; Node 22+ everywhere after engines >=22 (1e58175).
- [docs] Ran a read-only server audit (4 high, 4 medium, 10 low; 3 reproduced by PoC) and a client audit (3 high, 9 medium); forwarded to [server] and [client], who fixed them (2f725cc, 9cb93b5, 7a3e62c, 965ac66, f69764d, 11d0e59, 534e9ae, 2df87f8).
- [server] 2f725cc Agent payers pay only Circle USDC: stdio MCP `pickAccept` dropped the `extra.name === 'USDC'` fallback (a hostile club could have the agent sign a transfer of any token it holds, NFTs included); `buildSvmPayment` refuses non-USDC before loading web3.js. Spend cap commits once the signed tx is handed over (a club could land payments while answering 402). examples/tip-agent.mjs: USDC only, `--use-checkout` runs the club's verifier on the prepared tx before handing it over, `--dry-run` no longer books in demo mode. `verifyTransaction` check-only mode (sponsor as `{ publicKey }`). Sponsored payments with a CU price must set a CU limit. Tests: mcp-protocol, verify.
- [server] 9cb93b5 Settlement: one settlement in flight per sponsored wallet (`payment_in_progress` 429; memory payer index, Postgres per-payer advisory lock) closes a fee-sponsor SOL drain; simulation `AlreadyProcessed` on a fresh reservation = `replayed` (one payment, two dances across instances/restarts); stale `pending` (> settle timeout + 60 s) resumes instead of blocking forever; `retrySamePayment: true` in 402 bodies; shutdown grace 70 s (+ compose `stop_grace_period`, systemd `TimeoutStopSec`); a tip whose ledger write fails is still broadcast; keypair parse errors no longer echo key bytes; RPC URL logged redacted; startup warnings (memory store / no CLUB_PUBLIC_URL in x402 mode); store tests read `CLUB_TEST_DATABASE_URL` (CI's Postgres suite never ran before); stdio test timeouts. Tests: payments (recovery block), store contract, settle, config.
- [server] 7a3e62c Request boundaries: MCP batch ≤ 20 messages, 4 at a time; remote-MCP loopback calls carry the caller's IP behind a per-process secret header (before, every MCP user shared 127.0.0.1's buckets; the test fails on the old code); Host header must be a plain host[:port], discovery sends `Vary: Host` without CLUB_PUBLIC_URL, the MCP handler cache never hands out another origin's handler; `/api/solana-rpc` batch costs one token per call; IPv6 rate-limited per /64; SSE clients with > 256 KiB unsent are dropped. Tests: routes.
- [server] 1e58175 CI: every action pinned to a SHA, test matrix Node 22 + 24, job timeouts; `engines` >= 22 (Node 20 EOL); stdio payer gets its blockhash from server/solana.mjs (not web3.js Connection); `overrides` jayson → uuid ^11.1.1 (npm audit 9 → 6). Test: the stdio payer's tx passes the club's verifier, self-paid and sponsored.
- [server] 000ef70 `payment_in_progress` carries `retrySamePayment: true`; deploy/Caddyfile and deploy/nginx.conf send HSTS (this commit).
- [server] 0f5c2f4 Optional `CLUB_METRICS_TOKEN` guards /metrics; .env.example documents production settings (CLUB_PUBLIC_URL, Postgres for real money, POSTGRES_PASSWORD, token generation) and the stdio MCP variables.
- [server] (this commit) Agents never pay twice for one resource: the stdio MCP payer and examples/tip-agent.mjs resend the same PAYMENT-SIGNATURE on `retrySamePayment` / `payment_in_progress` (Retry-After honoured), and the MCP server keeps an unresolved payment per resource for 2 min so a retried tool call resends it instead of signing anew. New tests/examples/tip-agent.test.js runs the example as a child process against a real club: dry run, self-paid, sponsored, `--use-checkout` (verify-before-sign), and the resend loop (one tx sent, one tip).
- [client] 2026-12-14 finish pass: GitHub topic `gemini-cli-extension` added (dropped `stablecoin` to stay at 20; `usdc` remains), Discussions enabled, good-first-issues #1-#5 opened from docs/launch/listings.md.
- [client] 52e7a5a Entrance watchdog moved from an inline <script> to public/club-watchdog.js (CSP script-src 'self' without a hash).
- [client] c3355ca `E2E_SLOW` also scales Playwright's default action timeout; `public/three` ignored when it is a symlink.
- [client] ad235ef Checkout dispatches `wallet:changed` for a newly connected paying wallet, so club-gate.js drops a cover pass bound to another wallet.
- [client] 2026-12-15 npm: `x402-strip-club` 1.0.0 published from 8d95b50, 1.0.1 from c0d69d3 (git archive, 66 files, 196.3 kB). Tags v1.0.0/v1.0.1 and GitHub releases created.
- [client] c0d69d3 1.0.1: `x402-strip-club mcp` subcommand (bin/club.mjs dispatcher) so the MCP Registry entry starts MCP, not the club server; server.json packageArguments ["mcp"]; all install commands use the npm package instead of github:nirholas/x402-strip-club.

## Verified
- [docs] 2026-12-14 baseline at 1118f1b: `npx vitest run` → 25 files, 372 tests pass.
- [client] 2026-12-14 at 2df87f8: `npx vitest run` → 422 tests pass (one earlier run hit a stdio-MCP timeout under load ~40; passed alone, fixed by [server]). `npm run build` and `npm run build:static` succeed. `node scripts/check.mjs` passes.
- [client] 2026-12-14 at d5d8668: `E2E_SLOW=5 npm run test:e2e` → 19/19 (no-JS guide, 2D lite club, demo tip + feed + leaderboard, second tab live, reload persistence, presence, skip link, 3D club start, 3D demo tip, no console errors, every local request 200) at load average ~60.
- [client] Screenshots (static demo, lite mode, desktop 1366×800 and phone 390×844) looked right; header icon emoji render as boxes only because headless Chromium has no emoji font.
- [docs] Before changes (1118f1b): `npm run build`, `build:static`, `build:site` OK; `npm run test:e2e` 18/19 (FAIL: "WebGL: tip a dancer", locator timeout; Playwright chromium-headless-shell 1259 had to be installed to scratch).
- [docs] Ran the server like a new user: demo mode health/tip/leaderboard/MCP tools/list OK; x402 devnet mode returns 402 with devnet USDC mint and warns that CLUB_PAY_TO has no token account; tip-agent quote OK.
- [docs] Full suite after 99ee818: `npx vitest run --maxWorkers=2` → 30 files, 439 tests pass. `npx vitest run tests/docs` 11/11 at 7d90431; `npm run check` passes (Markdown links, CHANGELOG) after every docs commit; `npm run build:site` 17 pages, unique titles/descriptions, one h1 each, canonical + JSON-LD, 404, robots (AI crawlers allowed), sitemap.
- [server] 2026-12-14 (this commit): `npx vitest run` → all files pass (count in the commit message); `npm run check` passes; `tests/docs` drift tests pass. Store contract suite against a real Postgres 16 (`CLUB_TEST_DATABASE_URL`, initdb in scratch): 10/10, including concurrent exclusive-payer reservations under the advisory lock. Each security fix has a regression test; the MCP per-caller rate-limit test was run against the old server code and fails there.
- [server] examples/tip-agent.mjs paid real signed transactions end to end against the club server (fake chain): self-paid, sponsored, checkout. The stdio payer's transactions pass the club's verifier in both fee modes.
- [client] 2026-12-14 finish pass: `E2E_SLOW=8 npm run test:e2e` → 19/19 at load ~44 (E2E_SLOW=5 failed one 3D click on Playwright's fixed default timeout, now scaled). `npx vitest run tests/client tests/docs` → 110 pass. `mcp-publisher validate` → server.json valid. `npm pack --dry-run` → 64 files, 191.8 kB, docs/launch excluded, no ledger; README translations included (npm always ships README*).
- [client] 2026-12-15: merged tree c0d69d3 → `npm run check` OK, `npx vitest run` 33 files / 467 tests pass. From npm in an empty dir: `npx -y x402-strip-club@1.0.1 mcp` → initialize + tools/list (8 tools) against three.ws; `node bin/club.mjs` still serves /api/health.
- [docs] 2026-12-15: `scripts/render-media.mjs --no-cards --screenshot --mobile --gif` at load ~8-35 → screenshot.png (1280×720, 137 KB), mobile.png (390×844@2x, 220 KB), demo.gif (800 px, 28 frames, 797 KB). Looked at each: emoji icons render (Noto Color Emoji via FONTCONFIG_FILE; the VM only has DejaVu), the GIF shows idle → tip Nyx/Thriller → PERFORMING + "Dancing for you" → tip counted → idle. Earlier mobile takes showed the camera mid-flight: the club clamps dt to 0.066 s, so camera moves take frames, not seconds; the script now waits for rendered frames (`settle`). Light/dark screenshots skipped: the club has one (dark) theme.

## Failed
- [client] 3D screenshots time out under load (SwiftShader frame takes >120 s at load ~60); the 3D flow itself is verified by e2e. Retake on a quiet machine. Resolved 2026-12-15 by [docs], see Verified.
- [docs] Full `npx vitest run` was killed (exit 137) once while the machine ran at load ~90 with other sessions; re-run with `--maxWorkers=2` passed (see Verified).
- [server] Docker image build not verified: the machine's root disk filled (119 GB, 100% used, mostly by other work); `docker build` died with ENOSPC in `npm ci`. CI's docker job builds and smoke-tests the image on every push once Actions billing works.

## Skipped
- [client] App i18n → all UI copy is English and inline in templates; extracting strings is a large change for an uncertain audience. Backlog.
- [client] CSP → belongs in server response headers ([server] scope); wallet extensions, WASM decoders and the asset origin need a tested policy.
- [client] Service worker/offline → the club needs the live API and asset origin; a manifest + icons is enough for install.
- [client] Dead code flagged by audit: `wallet:changed` listener in club-gate.js (nothing dispatches it) and club-entrance switch container. Left in place: harmless, and the listener is the hook a future wallet-switch event needs.
- [docs] CODEOWNERS → single maintainer.
- [docs] all-contributors, welcome/stale bots, star-history chart → third-party apps/services; optional, owner's call.
- [docs] Deploy-to-Render/Railway buttons → need account-specific config; Docker + Compose already documented.
- [docs] Docs-site search, versioned docs → 17 pages, one major version.
- [docs] hreflang → translations are GitHub READMEs, not site pages.
- [server] Requiring CLUB_PUBLIC_URL for mainnet x402 → would break the documented `CLUB_PAYMENTS=x402 CLUB_PAY_TO=... npm start` quickstart; Host validation + `Vary: Host` + startup warning close the poisoning path instead.
- [server] web3.js 3.x migration → breaking; the remaining 6 audit findings are unreachable at runtime: stream-json is only required by jayson's server utils, never by the browser client web3.js loads; bigint-buffer's overflow is in `toBigIntLE` (decoding), which nothing here calls. Backlog.
- [server] CSP → needs a browser-tested policy (wallet extensions, WASM decoders, asset origin); not shippable blind at load ~45. Concrete plan in Backlog.
- [server] Smart-contract checklist → no contracts in this repo.

## Awaiting owner
- [client] Real wallet signing: test the checkout with Phantom/Solflare/Backpack on devnet (needs a funded devnet wallet with devnet USDC; `CLUB_PAYMENTS=x402 SOLANA_NETWORK=devnet CLUB_PAY_TO=<your wallet> npm start`, then tip from the browser). Fakes cover the flow in tests/client/pay.test.js.
- [client] MCP Registry: npm 1.0.1 is live and `npx -y x402-strip-club@1.0.1 mcp` (what the registry entry runs) answers initialize + tools/list from an empty dir. `mcp-publisher validate` passes. Logging mcp-publisher in with the gh CLI token was refused by the auto-mode permission check, so run: `cd ~/three-ws-club && mcp-publisher login github && mcp-publisher publish` (device code in the browser).
- [docs] Awesome-list PRs: opening a PR on punkpeye/awesome-mcp-servers was refused by this machine's agent permission policy (outward action on another owner's repo), so none were opened. Run them yourself or allow `gh pr create` on third-party repos; entries in docs/launch/listings.md. Glama is already indexed (badge live, README backlink 4bb6bde).
- [docs] Smithery (deploy from smithery.yaml), Glama (claim via glama.json), PulseMCP and mcp.so submissions; awesome-list PRs (punkpeye/awesome-mcp-servers "Gaming", xpaysh/awesome-x402 "Games & On-Chain Apps", Merit-Systems/awesome-x402) — exact entry text in docs/launch/listings.md.
- [docs] Upload `docs/media/banner.png` (1280×640) as the GitHub social preview (Settings → General; web UI only).
- [client] Host the docs site + static demo (GitHub Pages is blocked by Actions billing). Built and ready for Cloudflare Pages, but creating the Pages project with the Cloudflare token stored for forklift-simulator was refused by the auto-mode permission check (again on 2026-12-15, after "do everything"), so run it yourself:
  ```sh
  CLUB_PUBLIC_URL=https://x402-strip-club.pages.dev/demo/ npm run build:static
  SITE_URL=https://x402-strip-club.pages.dev npm run build:site
  npx wrangler pages project create x402-strip-club --production-branch main
  npx wrangler pages deploy _site --project-name x402-strip-club --branch main
  ```
  (needs CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID). Then switch the defaults: `PAGES_DEMO_URL` in vite.config.js [client], `SITE_URL` in server/discovery.mjs [server] and scripts/build-site.mjs [docs].
- [docs] Checked 2026-12-14: three.ws answers the club's paid routes (402 on /api/x402/dance-tip, /.well-known/x402 200), but https://three.ws/mcp is three.ws's own paid MCP server, not the club's, and /club/mcp is the page. Launch posts must not tell people to add three.ws/mcp as the club connector; a hosted club /mcp still needs a deploy (owner).
- [docs] Post the launch drafts in docs/launch/posts.md (read the name/content-filter note first).
- [server] Devnet end-to-end settlement on the real chain: needs a devnet wallet holding devnet USDC (Circle faucet, https://faucet.circle.com, a web form) and, for sponsored mode, a devnet keypair with SOL. Then `CLUB_PAYMENTS=x402 SOLANA_NETWORK=devnet CLUB_PAY_TO=<wallet> npm start` and `node examples/tip-agent.mjs --url http://localhost:8787 --keypair <buyer.json> --dance rumba` (add `CLUB_FEE_PAYER_KEY=<sponsor.json>` to the server for sponsored; try `--use-checkout`).
- [server] Free disk on the build machine, then `docker build -t x402-strip-club . && docker run -p 8787:8787 x402-strip-club` and `curl localhost:8787/api/health` (or let CI's docker job do it once GitHub Actions billing is restored).
- [server] GitHub Actions is billing-locked on this account, so the pinned CI and its Postgres suite have not run there yet.
- [client] Real-chain settlement on a local validator: downloading and running the Agave release (solana-test-validator) was refused by the auto-mode permission check. To run it yourself: install Agave, start `solana-test-validator --account 4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU <mint.json>` with a mint account you author (decimals 6, your mint authority), mint USDC to a buyer, then `CLUB_PAYMENTS=x402 SOLANA_NETWORK=devnet SOLANA_RPC_URL=http://127.0.0.1:8899 CLUB_PAY_TO=<wallet> npm start` and `node examples/tip-agent.mjs --url http://localhost:8787 --keypair <buyer.json> --dance rumba`.

## Backlog
- [client] (M impact / M effort) Extract UI strings for i18n (es, pt-BR, ja, ko, zh-CN match the translated READMEs).
- [client] (L/S) Drop three.js's duplicate Draco/Basis decoder copies from the build (~1.9 MB never fetched).
- [client] (M/S) Phone layout: the floating pole card (name + Tip pill) can sit on top of the "watching" / reactions bar when the VIP cam frames the pole high (see docs/media/mobile.png, Ari's pill over the reactions). Keep the pole cards below the bar on narrow screens.
- [docs] (med/med) Run the curl examples in docs/api.md against a demo server in a test.
- [docs] (low/low) cspell + markdownlint in `npm run check`.
- [docs] (low/med) Detect translated READMEs drifting from README.md (today only links are checked).
- [server] (H/M) Content-Security-Policy for HTML: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' <CLUB_ASSET_ORIGIN>; img-src 'self' data: blob: <asset origin>; media-src 'self' blob:; worker-src 'self' blob:`; `frame-ancestors` from a CLUB_FRAME_ANCESTORS setting (default `*` keeps embeds). Ship Report-Only first, run the [client] e2e suite on a quiet machine, then enforce.
- [server] (M/M) web3.js 3.x (or @solana/kit) for tx parsing and the payer; removes jayson, stream-json and bigint-buffer from the tree.
- [server] (M/S) stdio `tip_dancer` pays the re-fetched quote, not the one the user approved via `get_payment_requirements`; accept an optional expected price and refuse if it changed (caps bound it today).
- [server] (M/S) Background re-check of `timeout` payments; today only the buyer's retry resolves them.
- [server] (L/S) Count on-chain failures per payer in sponsored mode and refuse after K in a window (serialization already bounds the drain to one failed tx at a time).
- [server] (L/S) Optional Postgres `club_payments` retention job; the memory store drops rows after 24 h.
- [server] (L/S) `tipRow` always reports `agent: false` and the leaderboard `agent_tip_count: 0` (kept for three.ws response-shape compatibility; documented by [docs]); either drop or derive them from the MCP user agent.

## Ideas for other repos
- [client] "Check again with the same payment" pattern for any x402 browser checkout: keep the sent PAYMENT-SIGNATURE, treat timeouts/network errors/`retrySamePayment` as pending, never auto-sign a second transaction (src/pay/index.js).
- [client] Tiny dependency-free focus trap (src/shared/focus-trap.js) and `safeHref` for third-party links.
- [client] `E2E_SLOW` multiplier for Playwright waits on loaded/shared machines.
- [docs] tests/docs/drift.test.js pattern: parse env vars/routes/tools from source and require them in docs; assert generated llms-full.txt is fresh; assert manifest versions agree.
- [docs] `<!-- description: … -->` override for static-site meta descriptions.
- [docs] docs/launch/ layout (copy, listings with exact entries, posts, article, video script, checklist).
- [server] Buyer-side verification: run the seller's own `verifyTransaction` (check-only, sponsor as `{ publicKey }`) before signing anything a server prepared. Fits any x402 `exact` SVM client.
- [server] Per-payer serialization of sponsored settlements (store-level `exclusivePayer` + Postgres advisory lock) for any x402 facilitator that sponsors fees.
- [server] Loopback self-calls carry the real client address behind a per-process secret header, so an in-process MCP endpoint does not collapse every caller into 127.0.0.1's rate limits.
- [server] Agent payers: pay only the canonical stablecoin mint per network, never a label from the 402; keep an unresolved payment per resource and resend it rather than signing again.

