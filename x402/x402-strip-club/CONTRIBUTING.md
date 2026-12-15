# Contributing

Thanks for helping out. Small, focused pull requests are easiest to review.

## Setup

```sh
npm install
npm run dev        # http://localhost:5173, demo mode, API included
npm test
```

Node 22 or newer. `npm install` also copies the three.js Draco and Basis
decoders into `public/three/`.

## Before you open a pull request

- `npm run check` and `npm test` pass.
- `npm run build` and `npm run build:static` succeed.
- `npm run build:static && npm run test:e2e` passes (Playwright; `npx playwright install
  chromium-headless-shell` once, and `E2E_SLOW=5` multiplies every wait on a slow or
  busy machine).
- You tried the change in a browser. For payment changes, also try x402 mode on
  devnet ([tutorial 2](docs/tutorials/02-accept-real-tips-on-devnet.md)).
- New behaviour has a test. Payment verification changes need a test with a real
  signed transaction (see `tests/server/`).

## Where things live

See [docs/architecture.md](docs/architecture.md) and [AGENTS.md](AGENTS.md).
Code shared by the server and the browser lives in `shared/` and must stay free
of Node and DOM APIs.

## Assets

Every bundled asset needs a license that allows commercial redistribution and a
row in the `LICENSES.md` next to it. CC BY assets must also be credited on
screen. Assets with non-commercial or no-derivatives terms cannot be accepted.

## Style

ES modules, tabs, single quotes. Comments explain why, not what.

By contributing you agree that your work is licensed under Apache-2.0.
