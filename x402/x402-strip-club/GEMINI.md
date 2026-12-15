# GEMINI.md

Read [AGENTS.md](AGENTS.md): it is the source of truth for layout, commands and
rules in this repository. The short version:

- ES modules, tabs, single quotes, Node 22+. No new runtime dependencies.
- `shared/` stays isomorphic; money is USDC atomics strings via `shared/money.js`.
- Payment verification in `server/x402/` is security code: never loosen it, and
  test every change with a real signed transaction.
- The remote MCP endpoint never signs or pays; only the stdio server does, within caps.
- Content stays non-explicit. Dancers are 1 Nyx, 2 Ari, 3 Sable.
- Before finishing: `npm run check` and `npm test`; after editing docs, `npm run build:llms`.

To use a club from Gemini CLI (not to work on this repo), install the extension:
`gemini extensions install https://github.com/nirholas/x402-strip-club`.
