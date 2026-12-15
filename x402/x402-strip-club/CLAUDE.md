# CLAUDE.md

Read [AGENTS.md](AGENTS.md): layout, commands and rules for this repository.

The rules code comments refer to as "CLAUDE.md's avatar rule" and "the /club
rails (CLAUDE.md)" are in AGENTS.md under **Rules**. In short:

- **Avatar rule:** a dancer or visitor never renders frozen in a bind pose or
  T-pose; keep `src/animation-arm-relax.js` and `src/canonical-clip-gate.js` intact.
- **/club rails:** every committed asset has a commercial-compatible license and
  a row in the `LICENSES.md` beside it, CC BY work is credited on screen, and
  generated assets change through their builder script in `scripts/`.
- Keep the content non-explicit. No new runtime dependencies. Remote MCP never
  holds keys. Run `npm run check` and `npm test` before finishing.
