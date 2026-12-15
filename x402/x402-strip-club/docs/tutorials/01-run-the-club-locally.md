# 1. Run the club locally

In this tutorial you run the club on your machine, walk in, tip a dancer and
watch the tip arrive in a second browser window. Everything runs in demo mode:
no wallet, no money.

## Before you start

- Node.js 22 or newer: `node -v`
- Git
- A desktop browser with WebGL 2 (current Chrome, Edge, Firefox or Safari)

## Step 1: get the code

```sh
git clone https://github.com/nirholas/x402-strip-club.git
cd x402-strip-club
npm install
```

`npm install` also copies the three.js model decoders into `public/three/`.

## Step 2: start the development server

```sh
npm run dev
```

You will see something like:

```text
  VITE ready in 900 ms
  ➜  Local:   http://localhost:5173/
```

The development server runs the client with hot reload and the club API in demo
mode, on one port.

## Step 3: walk in

Open <http://localhost:5173>. The first load downloads the venues and avatars,
which takes a few seconds.

You are in an alley. Move with **W A S D** or the arrow keys and drag to look
around. Follow the minimap to the door and walk up to the bouncer. The door card
opens: press the button to pay the cover. In demo mode it is free, and the
bouncer lets you in.

Keep walking through the gallery to the club floor.

## Step 4: tip a dancer

The panel on the right lists three pole stations. For one of them:

1. Pick a routine from the menu, for example **Full Combo**.
2. Press **Tip**.

The dancer walks out from backstage, takes the pole and performs the routine to
its music. A row appears in **Live tips** and the leaderboard moves.

## Step 5: see the live room

Open <http://localhost:5173/?express> in a second window. `?express` skips the
alley and the door, so you land on the stage.

Tip from the first window. The second window shows the tip in its feed and the
dancer performs there too. Every viewer sees every tip: the server pushes each
one over Server-Sent Events (`/api/club/tips/stream`).

The viewer count at the top counts both windows.

## Step 6: look at the API

The browser talks to a small JSON API. Try it:

```sh
curl -s localhost:5173/api/club/config | head -c 400; echo
curl -s "localhost:5173/api/x402/dance-tip?dancer=2&dance=rumba"
curl -s "localhost:5173/api/club/leaderboard?window=day"
```

The second command tipped dancer 2 from the terminal; watch the browser. In demo
mode the ticket has `"demo": true` and no payer.

## Step 7: run the production server

```sh
npm run build
npm start
```

Open <http://localhost:8787>. This is the server you would deploy: it serves the
built client and the API from one Node process.

## What you learned

- The club is a Vite client plus a Node API, and demo mode needs no wallet.
- `?express` jumps straight to the stage.
- Tips are broadcast to every viewer in real time.

Next: [take real payments on devnet](02-accept-real-tips-on-devnet.md).
