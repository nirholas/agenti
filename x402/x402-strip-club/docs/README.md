# x402 Strip Club documentation

x402 Strip Club is a browser 3D nightclub built with three.js. Visitors walk in, pay
the cover at the door and tip dancers, and each tip is an
[x402](https://x402.org) payment in USDC on Solana that your own server
verifies and settles. This folder explains how to run it, configure it, extend
it and take real payments with it.

## Guides

| Guide | What it covers |
|---|---|
| [Getting started](getting-started.md) | Run the club locally in demo mode in a few minutes |
| [Configuration](configuration.md) | Every environment variable, with defaults |
| [Payments with x402](payments-x402.md) | How a tip is priced, signed, verified and settled on Solana |
| [API reference](api.md) | Every HTTP route, request and response |
| [MCP server](mcp.md) | MCP tools, transports, spend caps and setup for Claude, ChatGPT, Cursor, VS Code, Gemini, Grok |
| [AI agents](agents.md) | Discovery documents, paying the 402, the agent skill and safety |
| [Architecture](architecture.md) | How the client, server, stores and live room fit together |
| [Assets](assets.md) | Venues, props, audio, avatars and their licenses |
| [Deploy](deploy.md) | Docker, Postgres, reverse proxies, static hosting and production checklists |
| [Troubleshooting](troubleshooting.md) | Fixes for the problems people hit most |

## Tutorials

Step-by-step walkthroughs, in order of difficulty. See the [tutorial index](tutorials/README.md).

1. [Run the club locally](tutorials/01-run-the-club-locally.md)
2. [Accept real tips on Solana devnet](tutorials/02-accept-real-tips-on-devnet.md)
3. [Tip from an AI agent](tutorials/03-tip-from-an-ai-agent.md)
4. [Deploy with Docker and Postgres](tutorials/04-deploy-with-docker-and-postgres.md)
5. [Customize the dancers, music and venue](tutorials/05-customize-dancers-music-and-venue.md)

## Three ways to run it

| Mode | Payments | Needs | Use it for |
|---|---|---|---|
| Static demo | Simulated in the browser | Any static host | A shareable demo, GitHub Pages |
| Server, `CLUB_PAYMENTS=demo` | Free, simulated | Node 22+ | Development, events without money |
| Server, `CLUB_PAYMENTS=x402` | Real USDC on devnet or mainnet | Node 22+, a Solana wallet, an RPC | Production (live: [three.ws/club](https://three.ws/club)) |

Devices without WebGL 2 get a lightweight 2D version of the club automatically;
add `?lite` to the URL to force it, or `?express` to skip the walk-in.

The content is a stylised, non-explicit nightclub game: clothed avatars dance
routines, with no nudity or sexual content.
