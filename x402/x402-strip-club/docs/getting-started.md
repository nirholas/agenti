# Getting started

This gets the club running on your machine in demo mode, where tips are free and
no wallet is needed.

## Requirements

- Node.js 22 or newer (`node -v`)
- A browser with WebGL 2: any current Chrome, Edge, Firefox or Safari

## Install and run

```sh
git clone https://github.com/nirholas/x402-strip-club.git
cd x402-strip-club
npm install
npm run dev
```

Open <http://localhost:5173>. The development server runs the client and the API
together, in demo mode.

You start in an alley outside the club. Walk to the door (WASD or the arrow
keys, or the on-screen joystick on a phone), step up to the bouncer and enter.
Inside, pick a dancer, pick a routine and press **Tip**. The dancer walks out from
backstage and performs, and the tip shows up in the live feed and on the
leaderboard.

To skip the alley and the door, open <http://localhost:5173/?express>. (On a
club in x402 mode with a paid cover, `?express` skips only the alley: the cover
still has to be paid.)
Devices without WebGL 2 get a 2D version of the club automatically; add `?lite`
to the URL to try it.

## Production build

```sh
npm run build    # builds the client into dist/
npm start        # serves dist/ and the API on http://localhost:8787
```

`npm start` runs the same server you would deploy. It reads its settings from
environment variables ([configuration](configuration.md)); with none set it runs
in demo mode with an in-memory store.

## Static demo

```sh
npm run build:static
```

This writes `dist-static/`, a version of the club with the API built into the
page. It runs on any static host, under any path, with simulated tips. Open it in
two tabs and a tip in one plays in the other.

## Connect an AI assistant

Every club serves an MCP endpoint at `/mcp`, and the stdio server works with any
MCP client:

```sh
claude mcp add x402-strip-club -e X402_STRIP_CLUB_URL=http://localhost:8787 -- node bin/mcp.mjs
```

Then ask "who is on the leaderboard?" or "tip Ari for a rumba". Setup for other
clients: [MCP server](mcp.md).

## Next steps

- Take real payments on devnet: [tutorial 2](tutorials/02-accept-real-tips-on-devnet.md)
- Keep tips across restarts with Postgres: [deploy](deploy.md)
- Change the dancers and music: [tutorial 5](tutorials/05-customize-dancers-music-and-venue.md)
