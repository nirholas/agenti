# Launch posts

Drafts. Edit freely; keep every claim checkable in the repository. Replace
`<link>` with the final URL (repository, or a hosted demo when there is one).

## Show HN

**Title** (80 characters max):

> Show HN: A 3D nightclub where dancers perform when you pay them over HTTP 402

**First comment:**

> I wanted an x402 demo that a non-crypto person understands in five seconds: you
> press Tip, $0.001 in USDC moves, and a dancer walks out and performs for
> everyone in the room.
>
> Under the game is a complete x402 merchant in plain Node (no framework, no
> facilitator). The server decodes the signed Solana transaction, checks offline
> that it does nothing except transfer the exact price to its own token account
> (mint, amount, decimals, allowed instructions, fee-payer isolation, replay),
> then simulates, sends and confirms it itself. Tips go out to every viewer over
> Server-Sent Events.
>
> Agents are first-class buyers: anything that speaks x402 can tip with two HTTP
> requests, and there is an MCP server (stdio and Streamable HTTP) with spend caps.
> The stdio server pays only Circle USDC and counts a payment against the cap as
> soon as it hands the signed transaction over, even if the club then refuses it.
>
> Demo mode is free and needs no wallet. It is a stylised, clothed dance game:
> no nudity, no sexual content.
>
> Code (Apache-2.0): <link>. I would like feedback on the verification rules in
> `server/x402/verify.mjs` in particular.

## Product Hunt

Check the current content guidelines first (see the note on the name in
[README.md](README.md)).

- **Name:** x402 Strip Club
- **Tagline:** Tip a dancer over HTTP 402. Humans and AI agents welcome.
- **Description:** use "Medium description" from [copy.md](copy.md).
- **Topics:** Developer Tools, Open Source, Crypto, Artificial Intelligence, Games
- **Gallery:** screenshot, the tip checkout, the MCP tool call in Claude, the 402 in a terminal.
- **Maker comment:** the first two paragraphs of the Show HN comment.

## Reddit

One subreddit at a time, a day or more apart, and only where self-promotion of
open-source projects is allowed (read each sidebar first).

**r/solana** — *I built an open-source x402 merchant on Solana that settles its own USDC payments (as a 3D nightclub)*

> Every tip is an x402 v2 `exact` payment: the browser or agent signs one USDC
> TransferChecked, the server checks it offline and sends it itself. Optional fee
> sponsoring so buyers need only USDC. Works on devnet with faucet USDC. Source
> and docs: <link>. Happy to go through the verification rules.

**r/threejs** — *Multiplayer three.js nightclub: retargeted avatar dances, post-processing, and a 2D fallback without WebGL*

> The scene loads VRM/GLB avatars at runtime and retargets dance clips onto
> them, with a guard so no one ever freezes in a T-pose. Tips from any viewer
> trigger routines for everyone over SSE. Source: <link>.

**r/mcp** — *An MCP server where the tools spend real money, with caps: tip dancers over x402*

> Eight tools (club_info, leaderboard, get_payment_requirements, tip_dancer,
> pay_cover ...). The stdio server pays from an agent wallet within per-call and
> per-session caps and only in Circle USDC; the remote /mcp endpoint never holds
> keys and returns the 402 instead. Source: <link>.

**r/SideProject** — the one-liner plus a screenshot and <link>.

## X / Bluesky / Farcaster thread

1. A 3D nightclub where the dancers only perform when you pay them over HTTP.
   $0.001 USDC per tip, x402 on Solana, open source. 🧵 [screenshot]
2. Press Tip → the server answers `402 Payment Required` with the price → your
   wallet signs one USDC transfer → the server verifies and settles it itself →
   the dancer walks out for everyone watching. [GIF of a tip]
3. No facilitator, no account, no API key. The server checks the transaction does
   nothing but pay the exact price to its wallet, then sends it.
4. AI agents tip too: two HTTP requests, or the MCP server in Claude, Cursor,
   VS Code, Gemini CLI, ChatGPT. Spend caps on by default. [screenshot of a tool call]
5. Free demo mode, Docker image, Postgres, Apache-2.0: <link>

Bluesky: post 1 must fit 300 characters. Farcaster: one cast per item; post in
the /dev or /solana channels where relevant.

## LinkedIn

> Payments over plain HTTP are finally practical. x402 revives the old "402
> Payment Required" status: the server names a price, the client pays and asks
> again with proof. I built an open-source demo that makes it visible: a 3D
> nightclub where each $0.001 USDC tip on Solana makes a dancer perform for
> everyone in the room. People tip from a browser wallet; AI agents tip through
> the same 402 or an MCP server with spend caps. The server verifies and settles
> every payment itself. Code and docs: <link>
