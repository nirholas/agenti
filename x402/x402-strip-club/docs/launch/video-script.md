# Demo video script (about 75 seconds)

Screen recording at 1920×1080, browser plus one terminal. No voice needed;
captions carry the story. Record in demo mode for the club and on devnet for the
real payment shot.

| Time | Shot | Caption |
|---|---|---|
| 0:00 | The alley, walking to the door | "A nightclub where the dancers only perform when you pay them over HTTP." |
| 0:06 | Door card, pay the cover | "Pay the cover: an x402 payment, $0.01 in USDC." |
| 0:12 | Inside, three stages, pick Nyx and Rumba | "Pick a dancer and a routine." |
| 0:18 | Press Tip, wallet signs, dancer walks out | "Tip $0.001. Your wallet signs one USDC transfer." |
| 0:28 | Second browser window shows the same dance | "Everyone in the room sees it at once." |
| 0:34 | Terminal: `curl -i .../api/x402/dance-tip?dancer=1&dance=rumba` showing `402` | "Under the hood: HTTP 402 with the price." |
| 0:42 | Terminal: `node examples/tip-agent.mjs ... --keypair agent.json` → `200` ticket | "Pay it, ask again with the proof, get a ticket." |
| 0:50 | Claude (or Cursor) asked "tip Sable for a spin", tool call result | "AI agents tip through the MCP server, within spend caps." |
| 1:00 | Solscan transaction page | "Settled on Solana. No facilitator, no account." |
| 1:08 | README header | "Open source, self-hostable. github.com/nirholas/x402-strip-club" |

Export: MP4 for X and LinkedIn, a 15-second GIF of 0:18-0:30 for the README.
