# Listing copy

All facts below are checked against the repository. Update the numbers if the
defaults change.

## Name

x402 Strip Club

## One-liner (under 80 characters)

A 3D nightclub where dancers perform when you tip $0.001 USDC over x402.

## Tagline (under 60 characters)

Tip a dancer over HTTP 402. Humans and AI agents welcome.

## Short description (under 160 characters)

Self-hostable three.js nightclub: dancers perform when tipped $0.001 USDC over
x402 on Solana. Humans tip with a wallet; AI agents pay the 402 or use MCP.

## Medium description (about 300 characters)

x402 Strip Club is an open-source 3D nightclub in the browser. Tip $0.001 USDC
with the x402 payment protocol on Solana and a dancer takes the stage for
everyone in the room. The Node server verifies and settles payments itself, and
a built-in MCP server lets AI agents tip within spend caps. Demo mode is free.

## Long description

x402 Strip Club is a complete, self-hostable x402 merchant wrapped in a browser
game. Visitors walk in from the alley, pay a cover at the door and tip one of
three dancers (Nyx, Ari, Sable) to perform one of ten routines. Each tip is an
x402 v2 payment (`exact` scheme, USDC on Solana) of $0.001 by default.

The server is a small Node application with no framework and no facilitator: it
checks offline that a signed transaction does nothing but pay the exact price to
the club's wallet, then simulates, sends and confirms it itself, with replay
protection and optional fee sponsoring. Every tip is broadcast live over
Server-Sent Events, so everyone watching sees the dancer start at once.

AI agents are first-class buyers. Any x402 client can tip with two HTTP
requests, and the bundled MCP server (stdio and Streamable HTTP) gives Claude,
ChatGPT, Cursor, VS Code, Gemini CLI and others eight tools. The stdio server
pays only Circle USDC, within per-call and per-session caps; the remote endpoint
never holds keys. The club publishes `/.well-known/x402`, OpenAPI with `x-402`
pricing, `llms.txt`, an MCP server card and an A2A agent card.

Run it as a static demo with simulated tips, as a Node server in free demo
mode, or in x402 mode with real USDC on devnet or mainnet. Docker image and
Postgres support included. Apache-2.0.

Content: stylised, clothed avatars dancing routines such as rumba, hip hop and
pole spins. No nudity, no sexual content.

## Tags / topics

x402, http-402, micropayments, agentic-payments, ai-agents, mcp, mcp-server,
model-context-protocol, solana, usdc, stablecoin, threejs, webgl, browser-game,
3d, self-hosted, open-source, nodejs

## Categories

Developer tools · Payments · Web3 · Games · AI agents

## Links

<!-- Plain URLs on purpose: this list is pasted as text. -->
<!-- markdownlint-disable MD034 -->
- Live club: https://three.ws/club
- Source: https://github.com/nirholas/x402-strip-club
- Docs: https://github.com/nirholas/x402-strip-club/tree/main/docs
- MCP guide: https://github.com/nirholas/x402-strip-club/blob/main/docs/mcp.md
- License: Apache-2.0

<!-- markdownlint-enable MD034 -->

## Images

| File | Size | Use |
|---|---|---|
| `docs/media/banner.png` | 1280×640 | README header and the GitHub social preview (GitHub's recommended size) |
| `docs/media/og.png` | 1200×630 | Open Graph, X and LinkedIn link cards |
| `docs/media/screenshot.png` | 1280×720 | Gallery image 1 (three dancers, tip menu, feed) |

Regenerate them with `npm run media` after visual changes. Product Hunt wants
1270×760 gallery images; crop from a fresh screenshot rather than stretching.
