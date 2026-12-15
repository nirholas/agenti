# @three-ws/x402-payment-modal

**x402-payment-modal is a drop-in browser checkout for [x402](https://x402.org) paid endpoints: it turns an HTTP `402 Payment Required` response into a wallet payment and returns the paid result.**

The client is one ES module with zero runtime dependencies. It connects a wallet
(Phantom, Solflare, Backpack and other injected Solana wallets, or MetaMask and
any injected EVM wallet through EIP-3009), runs the `402 → sign → settle` flow,
and shows a receipt, with optional SIWX re-entry and client-side spending caps.
The package also ships a **server** checkout adapter for the Solana rail
(`./server`, `./server/express`, `./server/vercel`) and a **React** wrapper
(`./react`). Vanilla JS, no bundler required.

[![npm](https://img.shields.io/npm/v/@three-ws/x402-payment-modal.svg)](https://www.npmjs.com/package/@three-ws/x402-payment-modal)
[![npm downloads](https://img.shields.io/npm/dm/@three-ws/x402-payment-modal.svg)](https://www.npmjs.com/package/@three-ws/x402-payment-modal)
[![bundle size](https://img.shields.io/bundlephobia/minzip/@three-ws/x402-payment-modal.svg)](https://bundlephobia.com/package/@three-ws/x402-payment-modal)

```html
<script type="module" src="https://unpkg.com/@three-ws/x402-payment-modal"></script>

<button
  data-x402-endpoint="https://api.example.com/paid/summarize"
  data-x402-method="POST"
  data-x402-body='{"text":"hello"}'
  data-x402-merchant="Acme"
  data-x402-action="Summarize">
  Pay &amp; Run
</button>
```

That's the whole integration. Clicking the button opens the modal, runs the
payment, calls your endpoint with the signed `X-PAYMENT` header, and fires an
`x402:result` event with the response.

---

## Why

x402 lets any HTTP endpoint charge a micropayment per call: the server answers an
unpaid request with `402` and a list of accepted payments; the client pays and
retries with an `X-PAYMENT` header. The protocol is simple. The *wallet UX* is
not. This package is the missing front end: a single, framework-agnostic modal
that handles wallet detection, chain switching, signing, settlement, errors,
throttle retries, and the receipt, so you ship a paid endpoint in minutes.

- **Zero dependencies, zero build.** Plain ES module. Drop in a `<script>` tag or
  `import` it. The Solana/EVM crypto helpers are loaded lazily from a CDN *only*
  when a payment is actually attempted.
- **Solana + EVM.** Every injected Solana wallet it can find (Phantom, Solflare,
  Backpack, Glow, Coinbase Wallet, or any provider on `window.solana`) and any
  injected EVM wallet, discovered through EIP-6963 (USDC on Base, Arbitrum or
  Optimism via EIP-3009 `transferWithAuthorization`). The modal picks the right
  path from the 402 challenge.
- **USDC by default, multi-token if you want it.** USDC is the always-on default
  on Solana. Optionally offer a second SPL token (the modal ships a built-in
  `THREE` opt-in) and the buyer gets a token picker. Each token is recognized on
  sight (symbol, decimals). See
  [Accepting multiple Solana tokens](#accepting-multiple-solana-tokens).
- **SIWX re-entry.** If a wallet already paid for a resource, it can sign back in
  instead of paying again. See [docs/siwx.md](docs/siwx.md).
- **Spending caps.** Optional per-call / hourly / daily caps enforced in the
  browser. See [docs/spending-caps.md](docs/spending-caps.md).
- **Themeable.** Light + automatic dark mode, a full `--x402-*` design-token
  surface, runtime brand-matching, and a header logo. See
  [docs/theming.md](docs/theming.md).
- **Accessible.** Focus trap + restore, `aria-modal`, `aria-live` step
  announcements, `:focus-visible` rings, `prefers-reduced-motion`, keyboard `Esc`
  to close.
- **Server + React adapters in the box.** Framework-agnostic Solana checkout
  (`./server`) with Express and Vercel adapters, and a first-class React wrapper
  (`./react`), all behind separate export subpaths, all optional.

---

## Which x402 modal do I want?

This package has a lighter sibling, **[`@three-ws/x402-modal`](https://www.npmjs.com/package/@three-ws/x402-modal)**.
Both render a drop-in modal; choose by how much you need.

| | **`@three-ws/x402-payment-modal`** (this) | `@three-ws/x402-modal` |
| --- | --- | --- |
| Goal | Full checkout SDK: client **+ server + React** | Minimal client-only modal |
| Solana wallets | Phantom, Solflare, Backpack, Glow, Coinbase Wallet, any `window.solana` provider | Phantom |
| EVM wallets | Every injected wallet, discovered through EIP-6963 | The injected `window.ethereum` wallet |
| Solana checkout backend | Included: `./server` + Express + Vercel adapters | Not included; it calls a checkout endpoint you host |
| React wrapper | Yes: `./react` (`X402Button`, `useX402`) | No |
| Multi-token picker (USDC + opt-in SPL) | Yes | No |
| SIWX re-entry, spending caps, builder-code echo | Yes | Yes |
| Footprint | Larger (more surface) | Smaller, fewer knobs |

**Rule of thumb:** if you take Solana payments and want the checkout backend
included, want a React component, a token picker, or support for more wallets
than Phantom, use **this** package. If you only need a small paywall button and
already host the Solana checkout endpoint (or only take EVM payments), the
lighter `@three-ws/x402-modal` is enough.

## Package subpaths

Import only what you use. Each subpath is independent and its peer deps are
optional.

| Subpath | Import | Needs |
| --- | --- | --- |
| `.` | `@three-ws/x402-payment-modal` | nothing (browser) |
| `./min` | `@three-ws/x402-payment-modal/min` | nothing (pre-minified bundle) |
| `./server` | `@three-ws/x402-payment-modal/server` | `@solana/web3.js`, `@solana/spl-token` |
| `./server/express` | `@three-ws/x402-payment-modal/server/express` | + `express` |
| `./server/vercel` | `@three-ws/x402-payment-modal/server/vercel` | `@solana/web3.js`, `@solana/spl-token` |
| `./react` | `@three-ws/x402-payment-modal/react` | `react` |

---

## Install

**Via CDN (no build step):**

```html
<script type="module" src="https://unpkg.com/@three-ws/x402-payment-modal"></script>
```

**Via npm (bundler / framework):**

```bash
npm install @three-ws/x402-payment-modal
```

```js
import { pay, configure } from '@three-ws/x402-payment-modal';
```

> **Versions.** The newest build on npm is **1.2.1**. The source in this
> repository is **1.3.0** and carries fixes that are not published yet (see
> [CHANGELOG.md](CHANGELOG.md)). The npm build also ships different defaults
> from this source: see [Configuration](#configuration).

### Optional peer dependencies

The core client has **no runtime dependencies**. The other subpaths declare
*optional* peer deps. Install them only when you use that subpath:

| You use… | Install |
| --- | --- |
| `./server` or `./server/vercel` (Solana checkout) | `@solana/web3.js @solana/spl-token` |
| `./server/express` | `@solana/web3.js @solana/spl-token express` |
| `./react` | `react` (you already have it) |

```bash
# Solana checkout server
npm install @solana/web3.js @solana/spl-token
# …and express if you use the Express adapter
npm install express
```

> EVM-only sites need **nothing** server-side: the wallet signs EIP-3009
> typed-data entirely in the browser. The Solana/EVM crypto helpers used by the
> client are loaded lazily from a CDN **only** when a payment is attempted, so
> they are not in your bundle.

---

## Quick start

### 1. Declarative (HTML attributes)

Any element with `data-x402-endpoint` is auto-bound on load and re-scanned as the
DOM changes:

```html
<button
  data-x402-endpoint="/api/paid/translate"
  data-x402-method="POST"
  data-x402-body='{"text":"bonjour","to":"en"}'
  data-x402-merchant="Acme Translate"
  data-x402-action="Translate">
  Translate ($0.01)
</button>

<script type="module" src="https://unpkg.com/@three-ws/x402-payment-modal"></script>

<script>
  document.querySelector('button').addEventListener('x402:result', (e) => {
    console.log('paid + result:', e.detail.result);
  });
</script>
```

### 2. Programmatic

```js
import { pay } from '@three-ws/x402-payment-modal';

try {
  const { result, payment } = await pay({
    endpoint: '/api/paid/translate',
    method: 'POST',
    body: { text: 'bonjour', to: 'en' },
    merchant: 'Acme Translate',
    action: 'Translate',
  });
  console.log(result, 'tx:', payment?.transaction);
} catch (err) {
  if (err.code !== 'cancelled') console.error(err);
}
```

See the runnable [examples/](examples/): plain HTML, React, and an Express
server.

---

## Architecture

Three independent pieces, each optional except the client:

- **Client** (`.` / `./min`): renders the modal, detects wallets, drives the
  `402 → sign → settle` flow. Zero runtime deps.
- **Server adapter** (`./server*`): Solana only. Builds the SPL transfer the
  wallet signs and wraps it into the `X-PAYMENT` envelope. EVM never touches it.
- **React wrapper** (`./react`): `X402Button` + `useX402`, SSR-safe.

```mermaid
flowchart TD
    A[User clicks pay] --> B[Client: GET/POST endpoint]
    B --> C{HTTP 402 + accepts?}
    C -->|no, 200| X[Error: not an x402 endpoint]
    C -->|yes| D[discover: show price + network]
    D --> E[connect: pick & connect wallet]
    E --> F{network}
    F -->|EVM| G[sign EIP-3009 typed-data\nbrowser only, no server]
    F -->|Solana| H[POST ./server ?action=prepare]
    H --> I[Wallet signs the v0 tx]
    I --> J[POST ./server ?action=encode → X-PAYMENT]
    G --> K[verify: retry with X-PAYMENT]
    J --> K
    K --> L{settled?}
    L -->|429 throttle| K
    L -->|2xx| M[receipt + result → resolve PayResult]
    L -->|4xx/5xx| N[error + roll back any cap reservation]
```

Full walkthrough in [docs/architecture.md](docs/architecture.md).

---

## Client API

| Export | Signature | Purpose |
| --- | --- | --- |
| `pay` | `pay(opts) => Promise<PayResult>` | Open the modal and run a payment. |
| `configure` | `configure(opts) => Config` | Set checkout origin, branding, builder-code, CDN URLs. |
| `init` | `init() => void` | Bind `[data-x402-endpoint]` elements (auto-called). |
| `version` | `string` | Library version. |

Also exposed as `window.X402.{ pay, init, configure, version }` for inline
scripts.

**`pay(opts)`** takes these `opts`:

| Field | Type | Notes |
| --- | --- | --- |
| `endpoint` | `string` | **Required.** The paid (x402) URL. |
| `method` | `string` | Default `GET`, or `POST` when `body` is set. |
| `body` | `object \| string` | Objects are JSON-stringified. |
| `headers` | `object` | Extra headers merged into the paid call. |
| `merchant` | `string` | Shown in the modal header. |
| `action` | `string` | Shown in the modal header. |
| `autoConnect` | `boolean` | Skip the picker when exactly one wallet is detected. |
| `caps` | `SpendingCaps` | `{ maxPerCall, maxPerHour, maxPerDay }` in atomic micro-USD. |

Resolves to `PayResult`: `{ ok: true, result, payment?: { network, transaction,
payer }, siwx?: { address, network }, response: { status, headers } }`. Rejects
with an `Error` whose `.code === 'cancelled'` when the user closes the modal.

**DOM events** (bubbling `CustomEvent`s on the clicked element):
`x402:result` (`detail` = `PayResult`), `x402:error` (`detail` = `{ error }`),
`x402:siwx-signed` (`detail` = `{ address, network }`).

Full reference: [docs/api-reference.md](docs/api-reference.md).

---

## Configuration

Defaults work out of the box. Override host-specific bits with `configure()`:

```js
import { configure } from '@three-ws/x402-payment-modal';

configure({
  checkoutOrigin: 'https://pay.acme.com', // where your Solana checkout endpoint lives
  brand: { name: 'Acme', url: 'https://acme.com' },
  footerNote: 'Acme Pay',
});
```

…or with `data-*` attributes on the script tag (no inline module needed):

```html
<script type="module"
  src="https://unpkg.com/@three-ws/x402-payment-modal"
  data-x402-checkout-origin="https://pay.acme.com"
  data-x402-brand-name="Acme"
  data-x402-brand-url="https://acme.com"></script>
```

| Option | `data-*` attribute | Default |
| --- | --- | --- |
| `checkoutOrigin` | `data-x402-checkout-origin` | the script's own origin |
| `checkoutPath` | `data-x402-checkout-path` | `/api/x402-checkout` |
| `footerNote` | `data-x402-footer-note` | `x402 · onchain settled` |
| `brand.name` / `brand.url` | `data-x402-brand-name` / `-brand-url` | `null` (footer link hidden); see the npm note below |
| `brand.logo` | none | `null` (no header logo) |
| `theme` | none | `'auto'` (follow the OS) |
| `cssVars` | none | `null` (use built-in tokens) |
| `builderCode.wallet` / `.service` | `data-x402-builder-wallet` / `-builder-service` | `''` (no self-attribution); see the npm note below |
| `esm.solanaWeb3` / `esm.nobleHashesSha3` | none | pinned esm.sh URLs |

`theme` is `'auto' | 'light' | 'dark'`; `cssVars` is a flat map of `--x402-*`
design tokens (e.g. `{ '--x402-accent': '#ff5c00', '--x402-radius': '8px' }`) for
runtime brand-matching (see [docs/theming.md](docs/theming.md)). Repoint `esm.*`
at a self-hosted mirror if a strict Content-Security-Policy blocks `esm.sh`. (The
EVM/Base path needs no third-party code at all.)

> **The npm build has different defaults.** The table above describes the source
> in this repository. The 1.2.1 build on npm sets `brand` to
> `{ name: 'three.ws', url: 'https://three.ws' }`, so the modal footer shows a
> "Powered by three.ws" link, and sets `builderCode` to
> `{ wallet: '3d_agent', service: '3d_agent_modal' }`, which is echoed only when
> the endpoint's 402 challenge declares a builder-code extension. To turn both
> off on the npm build:
>
> ```js
> configure({ brand: { name: null, url: null }, builderCode: { wallet: '', service: '' } });
> ```

---

## Server (Solana only)

A Solana wallet signs a serialized transaction but does not build its
instructions, so the Solana path needs a tiny endpoint to build the SPL transfer and wrap the signed
tx into the `X-PAYMENT` envelope. The package ships it.

**Express:**

```js
import express from 'express';
import { x402CheckoutRouter } from '@three-ws/x402-payment-modal/server/express';

const app = express();
app.use(express.json());
app.use('/api/x402-checkout', x402CheckoutRouter({ rpcUrl: process.env.SOLANA_RPC_URL }));
app.listen(3000);
```

**Vercel / Next.js** (`api/x402-checkout.js`):

```js
export { default } from '@three-ws/x402-payment-modal/server/vercel';
```

Pass `rpcUrls: [...]` (an ordered list, tried with failover) instead of a single
`rpcUrl` for production: the public RPC is rate-limited and warns once at
startup. Lower-level helpers (`prepareSolanaCheckout`, `encodeX402Payment`,
`handleCheckout`, `CheckoutError`, `solanaAccept`) are exported from
`@three-ws/x402-payment-modal/server`. Full guide:
[docs/server-setup.md](docs/server-setup.md).

---

## React

The `./react` subpath ships a hook and a button. The browser-only core is
dynamically imported on first use, so both are **SSR-safe**: nothing runs during
render or on the server.

```jsx
import { X402Button, useX402 } from '@three-ws/x402-payment-modal/react';

// Drop-in button:
<X402Button
  endpoint="/api/paid/summarize"
  method="POST"
  body={{ url: 'https://en.wikipedia.org/wiki/x402' }}
  merchant="Acme"
  action="Summarize"
  label="Summarize for $0.01"
  onResult={(r) => console.log('paid', r.payment)}
  onError={(e) => console.error(e)}
/>;

// …or drive it yourself with the hook:
function Buy() {
  const { pay, isPaying, result, error } = useX402({ merchant: 'Acme' });
  return (
    <button disabled={isPaying} onClick={() => pay({ endpoint: '/api/paid/summarize' })}>
      {isPaying ? 'Processing…' : 'Pay'}
    </button>
  );
}
```

`useX402(defaults)` returns `{ pay, status, result, error, reset, isPaying }`
where `status` is `idle | paying | done | error`. Full reference:
[docs/react.md](docs/react.md).

---

## Accepting multiple Solana tokens

USDC is the default settlement asset, but an x402 challenge can list more than one
accepted payment. List a USDC accept **and** a second SPL-token accept on Solana,
and the modal renders a token picker: the buyer chooses which to pay in, the
headline price and the transaction follow the choice. No client wiring is needed: the
checkout endpoint already builds an SPL transfer for whatever mint the chosen
accept names. The package ships a built-in `THREE` opt-in token as a ready
example, but any mint works.

Build the accepts with the `solanaAccept` helper (no hardcoded mints):

```js
import { solanaAccept } from '@three-ws/x402-payment-modal/server';

// feePayer is your facilitator's sponsor account (pays the SOL network fee).
const accepts = [
  solanaAccept({ token: 'usdc',  uiAmount: 0.25, payTo, feePayer }), // $0.25 in USDC
  solanaAccept({ token: 'three', uiAmount: 1000, payTo, feePayer }), // or 1,000 THREE
];

// Return them in your 402 body / PAYMENT-REQUIRED envelope:
//   { x402Version: 2, accepts }
```

`solanaAccept` takes `token: 'usdc' | 'three'` (or an explicit `mint` for any
SPL token), the price as `uiAmount` (human units) or `amount` (atomic string),
and emits a spec-shaped `accept`. The constants `THREE_MINT`, `USDC_MINT_SOLANA`,
and `WELL_KNOWN_SOLANA_TOKENS` are exported too. On the client, the same mints
are exposed at `window.X402.tokens` for inline merchants.

> **Non-stable tokens float against the dollar.** The modal can't
> dollar-denominate a floating-price token for browser-side spending caps, so
> enforce caps for any non-stable token (like `THREE`) server-side. USDC and
> other stablecoin caps work in the browser as usual.

---

## Documentation

- [Architecture](docs/architecture.md): the full payment lifecycle.
- [Client API reference](docs/api-reference.md)
- [Server setup](docs/server-setup.md)
- [React reference](docs/react.md): `X402Button` + `useX402`.
- [Theming](docs/theming.md)
- [SIWX re-entry](docs/siwx.md)
- [Spending caps](docs/spending-caps.md)
- [Examples](docs/EXAMPLES.md): runnable plain-HTML, React, and Express samples.
- [Tutorial](TUTORIAL.md): build a paid endpoint end-to-end.
- [Contributing](CONTRIBUTING.md)

---

## Browser support

Modern evergreen browsers (ES2020, `BigInt`, dynamic `import()`, `fetch`,
`crypto.getRandomValues`). The Solana path needs an injected Solana wallet such
as [Phantom](https://phantom.app), Solflare or Backpack; the EVM path needs an
injected EVM wallet (EIP-6963 or `window.ethereum`).

## Security

- Payments are signed in the user's wallet. This package never sees a private
  key. The Solana checkout server only builds an unsigned transaction and base64-
  wraps the user-signed one; it cannot move funds.
- **SIWX** re-entry is a gasless CAIP-122 signature, never a transfer. The client
  detects the offer, signs, and submits the proof; the **server** must verify the
  nonce/domain/expiry/signature and check the entitlement (see
  [docs/siwx.md](docs/siwx.md)).
- Spending caps are a **client-side guardrail**, not a security boundary: a user
  can clear `localStorage`. Enforce real limits server-side.
- Pin the script to a version or self-host it for production (the lazily-loaded
  crypto helpers can be repointed at a mirror via `configure({ esm })` to satisfy
  a strict CSP).
- The settlement response (`X-PAYMENT-RESPONSE`) comes from the paid endpoint and
  is treated as untrusted: since 1.3.0 the transaction id is validated and
  HTML-escaped before it is shown in the receipt.
- The client cannot prove that a payment settled. Your endpoint (or its
  facilitator) must verify and settle the `X-PAYMENT` before returning the paid
  result.

## FAQ & troubleshooting

### What is x402-payment-modal?

A JavaScript package that puts a checkout in front of any endpoint speaking the
[x402](https://x402.org) protocol. You point it at a URL that answers `402
Payment Required`; it reads the price, connects the buyer's wallet, has them
sign, retries the request with the `X-PAYMENT` header, and hands your code the
paid response.

### Which wallets, chains and tokens does it support?

On Solana: Phantom, Solflare, Backpack, Glow, Coinbase Wallet and any other
provider injected at `window.solana`, paying USDC or any SPL token the endpoint
lists (legacy SPL Token and Token-2022). On EVM: any injected wallet found
through EIP-6963 or `window.ethereum`, paying a token that supports EIP-3009
`transferWithAuthorization` (USDC) on Base, Base Sepolia, Arbitrum or Optimism.

### Do I need a server?

Only for **Solana**. EVM signs EIP-3009 typed-data entirely in the browser. For
Solana, mount `./server` so the modal can build the SPL transfer the wallet
signs. See [docs/server-setup.md](docs/server-setup.md). In both cases your paid
endpoint still has to verify and settle the payment itself; this package is the
buyer's side.

### Does it work with React, Next.js or no framework at all?

Yes to all three. The core is a plain ES module that works from a `<script>` tag.
`./react` adds `X402Button` and `useX402`, which load the browser core on first
use, and since 1.2.1 the client entry can be imported during server rendering
without throwing.

### The modal opens but says "Couldn't confirm the price."

Discovery hit a response that wasn't an x402 challenge. The endpoint must answer
the *unpaid* request with HTTP `402` (or an MCP-style `401`) carrying an `accepts`
array, in the JSON body or a base64 `payment-required` header. A `200` means the
endpoint isn't paywalled; the modal surfaces that instead of silently succeeding.
On 1.2.1 and earlier, `pay({ endpoint, body })` with no `method` also ends here,
because the call goes out as GET with a body; pass `method: 'POST'` or use 1.3.0.

### Solana payments fail with an RPC error under load.

You're on the public RPC (it warns once at startup). Pass a dedicated endpoint,
`x402CheckoutRouter({ rpcUrls: ['https://your-rpc-url', ...] })`, and the
adapter rotates across the list on transient failures.

### A Token-2022 mint (e.g. THREE) wouldn't settle in an older version.

Fixed in 1.2.0. The server now detects each mint's owning program (legacy SPL
Token vs Token-2022) and derives ATAs and `transferChecked` against the right one.

### `esm.sh` is blocked by my Content-Security-Policy.

The client lazy-loads `@solana/web3.js` and `@noble/hashes` from a CDN only when a
payment is attempted. Repoint them at a self-hosted mirror:
`configure({ esm: { solanaWeb3: '/vendor/solana-web3.js', nobleHashesSha3: '/vendor/noble-sha3.js' } })`.
EVM-only sites load no third-party code at all.

### Why did `pay()` reject?

A user dismissing the modal rejects with `err.code === 'cancelled'`. Treat it as
a no-op, not a failure. Any other rejection is a real error. The declarative
auto-binder swallows cancellation and only fires `x402:error` for genuine failures.

### My spending caps don't apply to a non-stablecoin.

Browser caps are denominated in micro-USD and the dependency-free client doesn't
fetch live prices, so caps only bind stablecoins (USDC/USDT/DAI). Enforce caps for
floating-price tokens server-side. See [docs/spending-caps.md](docs/spending-caps.md).

### Can the user pick which token to pay in?

Yes. If the 402 challenge lists more than one Solana `accept`, the modal renders
a token picker. See [Accepting multiple Solana tokens](#accepting-multiple-solana-tokens).

### Why does the modal show "Powered by three.ws" when I installed from npm?

The npm build (1.2.1) defaults `brand` to three.ws; the source in this
repository defaults it to nothing. Clear it with
`configure({ brand: { name: null, url: null } })`, or set your own name and URL.
See [Configuration](#configuration).

### What is the license?

Proprietary, all rights reserved. The source is public to read, but the
[LICENSE](LICENSE) does not grant permission to use, copy, modify or
redistribute it without written permission from the copyright holder. Read it
before you build on this package.

---

## Related packages

- **[`@three-ws/x402-modal`](https://www.npmjs.com/package/@three-ws/x402-modal)**:
  the lighter client-only sibling. See [the comparison above](#which-x402-modal-do-i-want).
- **[x402 protocol](https://x402.org)**: the open "HTTP 402 Payment Required"
  micropayment standard this package implements (v2 envelope).

## License

All rights reserved. See [LICENSE](LICENSE).

<!-- three.ws:growth -->
## Support the project

If x402-payment-modal saves you time, **[star it on GitHub](https://github.com/nirholas/x402-payment-modal)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-payment-modal%3A%20The%20complete%20drop-in%20checkout%20for%20any%20x402%20paid%20endpoint%3A%20wallet%20connect%2C%20sign%2C%20settle%2C%20receipt&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-payment-modal) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-payment-modal%3A%20The%20complete%20drop-in%20checkout%20for%20any%20x402%20paid%20endpoint%3A%20wallet%20connect%2C%20sign%2C%20settle%2C%20receipt%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-payment-modal) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-payment-modal) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-payment-modal&t=x402-payment-modal%3A%20The%20complete%20drop-in%20checkout%20for%20any%20x402%20paid%20endpoint%3A%20wallet%20connect%2C%20sign%2C%20settle%2C%20receipt) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-payment-modal&title=x402-payment-modal%3A%20The%20complete%20drop-in%20checkout%20for%20any%20x402%20paid%20endpoint%3A%20wallet%20connect%2C%20sign%2C%20settle%2C%20receipt)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-payment-modal` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-payment-modal/issues) or [start a discussion](https://github.com/nirholas/x402-payment-modal/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-payment-modal)](https://github.com/nirholas/x402-payment-modal/graphs/contributors)

<!-- /three.ws:growth -->
