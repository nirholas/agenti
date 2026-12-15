# x402-otp-relay

x402-otp-relay is a self-hosted TypeScript Express server and inbound SMTP relay that rents disposable email mailboxes to AI agents and returns the one-time passcode (OTP) from the mail that arrives. Renting a mailbox costs $0.01 and reading its extracted codes costs $0.002, both paid in USDC over [x402](https://x402.org), the HTTP 402 payment protocol, on Base or Solana. An agent pays, pastes the relay address into a signup form, polls a free endpoint until mail lands, then pays once for the ranked, confidence-scored codes.

It is not a demo or a stub. The SMTP server (`smtp-server`), the MIME parser (`mailparser`) and the extractor are real, there are no API keys and no upstream service, and the only thing between it and live verification email is an MX record for your relay domain.

## Install and run

Requires Node `^22.20.0 || >=24.5.0` and npm.

```bash
git clone https://github.com/nirholas/x402-otp-relay
cd x402-otp-relay
npm install
cp .env.example .env   # optional, but read "Payment rails" below before you expose it
npm run dev            # HTTP on http://localhost:4035, inbound SMTP on port 2525
```

Check it and look at the paywall:

```bash
curl -s localhost:4035/health | jq '{smtp, mailboxes}'
curl -si -X POST localhost:4035/mailbox
```

The second call answers `402 Payment Required` with `{"x402Version":1,"error":"X-PAYMENT header is required","accepts":[...]}`, one `accepts` entry per rail (`maxAmountRequired` `"10000"` is $0.01 in USDC base units).

To run the whole cycle (rent, deliver a real email to the SMTP port, poll for free, pay for the code) with a funded Base Sepolia wallet, start the server and run this in another terminal. Testnet USDC comes from [faucet.circle.com](https://faucet.circle.com):

```bash
PRIVATE_KEY=0xFundedBaseSepoliaKey npm run client
```

Without `PRIVATE_KEY` the script stops at the 402 and prints the challenge. The npm package `x402-otp-relay` (0.1.0) ships the compiled library only (store, SMTP relay, extractor, paywall middleware, see "Use it as a library"), not a runnable service. Its tarball still declares `node >=18`, older than this repository's range.

## API

| Route | Price | What you get back |
|---|---|---|
| `POST /mailbox` | **$0.01** | `{ relayAddress, mailboxToken, expiry, createdAt, label, pollUrl }`, HMAC-signed, plus `smtp` and `paidWith` |
| `GET /codes/:token` | **$0.002** | Codes extracted from mail received so far, ranked with confidence, plus `best`, `links` and the message list |
| `GET /messages/:token` | free | Message metadata and `messageCount`, no codes. **Poll this while waiting** |
| `DELETE /mailbox/:token` | free | Release a mailbox early |
| `POST /verify` | free | Signature check on any signed record |
| `GET /health`, `GET /.well-known/x402` | free | Liveness, rails, SMTP status, mailbox count; payment manifest |

`POST /mailbox` takes an optional JSON body: `label` (echoed back) and `ttlSeconds`. Values below 60 are raised to 60, and the maximum is 24 hours whatever `MAILBOX_TTL_MS` is. Without `ttlSeconds` the mailbox lives `MAILBOX_TTL_MS` (15 minutes by default). Full reference: [docs/api.md](docs/api.md) and [openapi.json](openapi.json).

### The loop that costs $0.012

The naive version, polling `/codes` once a second for thirty seconds, costs $0.06 and mostly buys empty arrays. The free metadata poll exists precisely so you don't:

```ts
const { mailbox } = await pay(`${BASE}/mailbox`, { method: "POST" }).then(r => r.json());   // $0.01
const token = mailbox.payload.mailboxToken;
// ...paste mailbox.payload.relayAddress into the signup form...

for (let i = 0; i < 30; i++) {                                                              // free
  const { messageCount } = await fetch(`${BASE}/messages/${token}`).then(r => r.json());
  if (messageCount > 0) break;
  await new Promise(r => setTimeout(r, 1000));
}

const { result } = await pay(`${BASE}/codes/${token}`).then(r => r.json());                 // $0.002
result.payload.best.code;   // "481920"
```

## Extraction is the hard part

A verification email is a haystack full of numbers: order ids, years, prices, phone numbers, tracking codes, footer addresses. "First six digits wins" is wrong often enough to burn login attempts, and a wrong code sometimes locks the account.

So codes come back **ranked, with a confidence score, the method that found them, and the surrounding text**:

```jsonc
{
  "code": "481920",
  "kind": "numeric",
  "confidence": 0.95,
  "method": "labelled",
  "source": "subject",
  "context": "481920 is your verification code"
}
```

Three tiers, most trustworthy first:

| tier | confidence | what it is |
|---|---|---|
| **labelled** | 0.9-0.95 | Adjacent to "verification code", "one-time passcode", "your PIN" and similar labels: the sender told us what it is |
| **structural** | 0.7-0.75 | Standing alone on its own line, or code-shaped in the subject |
| **magic link** | 0.8 | A URL whose path says verify, confirm or login, returned **separately** since following one is a different action from typing a code |

A candidate is 4 to 10 digits, a grouped `123-456`, or 4 to 10 letters and digits with at least two digits (so "expires" never counts). Everything is then filtered against things that merely look like codes: years, prices (`$1234.56`), phone numbers, dates, order and invoice references, copyright footers, unsubscribe text, and digits that are part of a longer number. HTML-only mail is converted to text first, because plenty of senders never include a text part.

The extractor is exported on its own and works on any message:

```ts
import { extractCodes, bestCode } from "x402-otp-relay";

bestCode({ subject: "Verify", text: "Your verification code is 481920. Order 88123491, $12.99" });
// { code: "481920", confidence: 0.9, method: "labelled", ... }   <- not the order id, not the price
```

## Real SMTP, not a webhook

Inbound mail arrives over actual SMTP, parsed with `mailparser`, so MIME, quoted-printable, base64 and HTML-only mail all work. Point an MX record at it and real verification email lands here:

```
relay.example.com.  IN  MX  10  smtp.example.com.
```

The address is a **hash of the token**, not the token:

```
POST /mailbox  ->  relayAddress: otp-9dc876f944af47e6978c@relay.example.com   <- public
                   mailboxToken: cSrQEfBpVBX1nH2k...                          <- secret
```

That distinction matters. The address gets typed into someone else's form and ends up in their logs, their CRM, and probably a support ticket. It must not be the thing that can read the mailbox.

Unknown recipients get a `550`, messages are capped at 1 MB, each mailbox keeps its 20 newest messages, and mailboxes expire: 15 minutes by default, longer than any OTP's own validity and short enough that this isn't a standing pile of other people's verification codes. Mailboxes and their mail (bodies included) are persisted as plain JSON to `MAILBOX_FILE` (`data/mailboxes.json`), so protect that file and the machine it sits on.

## Payment rails

Every paid route answers an unpaid request with a `402` whose `accepts[]` has one entry per configured rail, and the client picks one: USDC on Base or USDC on Solana. The client retries with the `X-PAYMENT` header, and the server verifies **and settles** the payment with that rail's facilitator **before** the route handler runs (`src/payments.ts`), then returns the receipt in `X-PAYMENT-RESPONSE` and in `paidWith`.

What the defaults really do (code read 2026-12-10, facilitator lists fetched the same day):

- **Base** defaults to `base-sepolia` (testnet) with the facilitator `https://x402.org/facilitator`. `NETWORK=base` selects mainnet.
- **Solana** defaults to **mainnet** (`solana`) with the facilitator `https://facilitator.payai.network`. Only the exact value `SOLANA_NETWORK=devnet` selects `solana-devnet`; any other value, including the `mainnet-beta` that `.env.example` shows, means mainnet.
- A default install therefore offers a testnet Base rail next to a mainnet Solana rail. A client that pays the Solana entry moves real USDC to `SOLANA_PAY_TO_ADDRESS`, which defaults to a public receive address of the x402 suite, not yours. Set both `PAY_TO_ADDRESS` and `SOLANA_PAY_TO_ADDRESS` before you expose the server. The startup banner prints a note while a default is active.
- The two facilitators are not interchangeable. `https://x402.org/facilitator/supported` lists only test networks (Base Sepolia, Solana devnet and a few others). `https://facilitator.payai.network/supported` lists x402 v1 `exact` for `base`, `base-sepolia`, `solana` and `solana-devnet` (and other EVM chains). So one public facilitator, PayAI, can settle both of this server's rails, including mainnet. For Base mainnet set `NETWORK=base` and `FACILITATOR_URL=https://facilitator.payai.network`, and check the `/supported` list of whichever facilitator you pick before going live.
- **The Solana entry advertises a devnet fee payer by default.** The 402 carries `extra: { name, decimals, feePayer, amount }`, which x402 1.x Solana clients read as the account that pays the network fee. With no `SOLANA_FEE_PAYER` set, `feePayer` is `2wKupLR9q6wXYppw8Gr2NvWxKBUqm4PPJKkQfoxHDBg4`, which PayAI lists for `solana-devnet`, while the default network is mainnet, where PayAI lists `CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww`. For mainnet Solana set `SOLANA_FEE_PAYER=CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww`, and for devnet leave it unset or use the devnet value. Facilitators publish their fee payer in `/supported`, so re-read it before you rely on this value. This has not been tested with a mainnet payment against the default challenge.
- **Payment is settled before the handler runs, so a paid request can still fail.** `GET /codes/:token` with an unknown or expired token returns `404 MAILBOX_NOT_FOUND` after the $0.002 has settled. Poll the free `GET /messages/:token` first (it returns the same 404 without charging) and only pay for `/codes` when it reports `messageCount > 0`.

A mainnet configuration for both rails, using the PayAI facilitator, looks like this:

```bash
NETWORK=base
FACILITATOR_URL=https://facilitator.payai.network
SOLANA_FEE_PAYER=CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww
PAY_TO_ADDRESS=0xYourBaseAddress
SOLANA_PAY_TO_ADDRESS=YourSolanaAddress
SIGNING_SECRET=$(openssl rand -hex 32)
RELAY_DOMAIN=relay.example.com
SMTP_PORT=25
```

## Configuration

Copy `.env.example` to `.env`. Everything is optional.

| Variable | Default | Meaning |
|---|---|---|
| `PAY_TO_ADDRESS` | suite public Base address | USDC receive address on Base |
| `SOLANA_PAY_TO_ADDRESS` | suite public Solana address | USDC receive address on Solana |
| `NETWORK` | `base-sepolia` | `base-sepolia` or `base` |
| `SOLANA_NETWORK` | mainnet (`solana`) | `devnet` selects `solana-devnet` |
| `FACILITATOR_URL` | `https://x402.org/facilitator` | Facilitator for the Base rail |
| `SOLANA_FACILITATOR_URL` | `https://facilitator.payai.network` | Facilitator for the Solana rail |
| `SOLANA_FEE_PAYER` | PayAI's devnet fee payer | Fee payer advertised in the Solana 402 (set it to the mainnet one, see above) |
| `RELAY_DOMAIN` | `relay.localhost` | Domain of issued addresses. Its MX record must point at this server for real mail |
| `SMTP_PORT` | `2525` | Inbound SMTP port. Real mail needs 25 (root or `CAP_NET_BIND_SERVICE`) |
| `SMTP_HOST` | all interfaces | Bind address for the SMTP listener |
| `MAILBOX_TTL_MS` | `900000` | Default mailbox lifetime, capped at 24 hours |
| `MAILBOX_FILE` | `data/mailboxes.json` | Where mailboxes and mail are persisted |
| `SIGNING_SECRET` | `x402-otp-relay-dev-secret-change-me` | HMAC key for signed mailbox and code records |
| `PUBLIC_BASE_URL` | request host | Origin used in the `resource` field of 402 challenges behind a proxy |
| `PORT` | `4035` | HTTP listen port |

**Set `SIGNING_SECRET` in production.** The default is written in this repository. The mailbox token itself is random (24 bytes from `crypto.randomBytes`), so the secret does not give anyone access to a mailbox, but with a known key anyone can forge a signed record, and `POST /verify` will report it as valid.

The server reads `public/` and `public/.well-known/x402` relative to the working directory, so start it from the repository root. The Solana browser checkout path (`/api/x402-checkout`) comes from [`@three-ws/x402-payment-modal`](https://www.npmjs.com/package/@three-ws/x402-payment-modal); `SOLANA_RPC_URL` and `SOLANA_DEVNET_RPC_URL` configure it.

## Use it as a library

```ts
import { MailboxStore, SmtpRelay, extractCodes } from "x402-otp-relay";

const store = new MailboxStore({ domain: "relay.example.com", ttlMs: 15 * 60_000 });
await new SmtpRelay({ store, port: 25 }).listen();

const box = store.create({ label: "signup-run-8812" });
box.address;   // otp-3f9c...@relay.example.com
box.token;     // the credential

store.codes(box.token);      // ranked codes across every message
store.messages(box.token);   // full messages, newest first
store.release(box.token);    // done
```

| export | what it is |
|---|---|
| `MailboxStore` | `create`, `get`, `accepts`, `deliver`, `messages`, `codes`, `release`, `sweep`, `stats` |
| `SmtpRelay` | `listen()`, `close()`, `isListening`: the inbound MX |
| `extractCodes(message)` / `bestCode(message)` | The extractor, usable standalone |
| `htmlToText(html)` | Tag stripping and entity decoding for HTML-only mail |
| `localPartFor(token)` | The address derivation, if you need to reproduce it |
| `paywall(routePrices, { service })` | The dual-rail x402 middleware, reusable |

## What this is not for

The service exists so an agent can complete a verification step **for an account it is legitimately setting up or operating**. Using a disposable relay to evade a service's identity requirements, create bulk fake accounts, or receive codes for an account that isn't yours is abuse, and in the last case likely a crime. If you run a deployment, you can see every code that passes through it; treat that accordingly, and set a short TTL.

## For AI agents

- [skill.md](skill.md): agent-facing contract with routes, prices, confidence scores and the $0.012 loop.
- [/.well-known/x402](public/.well-known/x402): machine-readable payment manifest with input and output schemas, for indexers such as [x402scan.com](https://x402scan.com) and [agentic.market](https://agentic.market).
- [openapi.json](openapi.json): OpenAPI 3.1 including the 402 response.
- [examples/mcp-tool.md](examples/mcp-tool.md): the rent, wait, read cycle as Claude tools. [examples/agent-client.ts](examples/agent-client.ts) runs it with `x402-fetch` on the Base rail.
- [docs/agents.md](docs/agents.md): agent guide. Coding agents: see [AGENTS.md](AGENTS.md). A Claude Code plugin with a skill for these routes is in `plugins/x402-otp-relay`.

## FAQ

### What is x402-otp-relay?

A TypeScript Express server with a built-in SMTP listener that gives an agent a disposable email address, receives the verification email sent to it, extracts the code and sells it per request over x402. It stores mailboxes in a JSON file and needs no database or third-party mail API.

### How much does it cost?

$0.01 to rent a mailbox (`POST /mailbox`) and $0.002 per `GET /codes/:token`, both in USDC (the `PRICES` constant in `src/server.ts`). `GET /messages/:token`, `DELETE /mailbox/:token`, `POST /verify` and `GET /health` are free. The loop in this README costs $0.012.

### Do I need an email provider or API key?

No. The server speaks SMTP itself. For real mail you need a domain you control, an MX record pointing at the machine, and port 25 reachable (or a forwarder to `SMTP_PORT`). Locally, `RELAY_DOMAIN=relay.localhost` works for mail you deliver straight to the SMTP port, which is what `examples/agent-client.ts` does.

### Am I charged if the mailbox does not exist or no mail arrived?

An empty `codes` list from a live mailbox is a valid paid answer, so yes. An unknown or expired token on `GET /codes/:token` also returns a 404 after the payment has settled, because the paywall settles before the handler. Poll `GET /messages/:token` (free, same 404) first. A payment the facilitator rejects never reaches the handler and returns a 402 again.

### Which chains and wallets work?

USDC on Base (`base-sepolia` by default, `base` with `NETWORK=base`) and on Solana (mainnet by default, `solana-devnet` with `SOLANA_NETWORK=devnet`). Agents use any x402 v1 client, for example `x402-fetch`. Read "Payment rails" for the facilitator and fee payer settings each network needs.

### How long does a mailbox live, and how many emails does it hold?

15 minutes by default (`MAILBOX_TTL_MS`). A caller may ask for 60 seconds to 24 hours with `ttlSeconds`, and 24 hours is also the cap on the server setting. A mailbox keeps its 20 newest messages, each up to 1 MB. Expired mailboxes stop accepting mail and are no longer readable.

### How does it pick the right code from an email?

It scores candidates in three tiers (labelled, structural, magic link), rejects years, prices, phone numbers, dates, order references and similar, and returns every candidate ranked with `confidence`, `method`, `source` and surrounding `context`. `best` is the top non-link candidate. Read `confidence` yourself: a 0.7 structural match is a guess, a 0.95 labelled one is the sender's own label.

### Is the mailbox address a secret?

No. `relayAddress` is a SHA-256 hash of the token (`localPartFor` in `src/mailbox.ts`) and is meant to be shared. `mailboxToken` is the credential for reading it: keep it out of anything you paste into a form.

### Is it published to npm?

The library is, as `x402-otp-relay@0.1.0` (`npm install x402-otp-relay`). The HTTP service is run from a clone.

## Docs

Site: <https://nirholas.github.io/x402-otp-relay/>. [Tutorial](docs/tutorial.md), [API reference](docs/api.md), [For agents](docs/agents.md). Part of the [x402 Suite](https://github.com/nirholas/x402-suite).

## Support

Questions, integration help or a bug report: **nichxbt@gmail.com** or open an [issue](https://github.com/nirholas/x402-otp-relay/issues).

## License

[Apache-2.0](LICENSE)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=nirholas/x402-otp-relay&type=Date)](https://www.star-history.com/#nirholas/x402-otp-relay&Date)

<!-- three.ws:growth -->
## Support the project

If x402-otp-relay saves you time, **[star it on GitHub](https://github.com/nirholas/x402-otp-relay)**. Stars are how other developers and AI agents find the repositories worth trusting, and they cost you one click.

Know someone who would use it? [Post on X](https://twitter.com/intent/tweet?text=x402-otp-relay%3A%20The%20'code%20sent%20to%20your%20email'%20step%2C%20solved%20for%20agents%3A%20paid%20relay%20mailboxes%2C%20retrieved%20OTP%20codes&url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-otp-relay) · [Share on Bluesky](https://bsky.app/intent/compose?text=x402-otp-relay%3A%20The%20'code%20sent%20to%20your%20email'%20step%2C%20solved%20for%20agents%3A%20paid%20relay%20mailboxes%2C%20retrieved%20OTP%20codes%20https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-otp-relay) · [Share on LinkedIn](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-otp-relay) · [Submit to Hacker News](https://news.ycombinator.com/submitlink?u=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-otp-relay&t=x402-otp-relay%3A%20The%20'code%20sent%20to%20your%20email'%20step%2C%20solved%20for%20agents%3A%20paid%20relay%20mailboxes%2C%20retrieved%20OTP%20codes) · [Share on Reddit](https://www.reddit.com/submit?url=https%3A%2F%2Fgithub.com%2Fnirholas%2Fx402-otp-relay&title=x402-otp-relay%3A%20The%20'code%20sent%20to%20your%20email'%20step%2C%20solved%20for%20agents%3A%20paid%20relay%20mailboxes%2C%20retrieved%20OTP%20codes)

## Built for AI agents too

Coding agents and LLM tooling can read this repo directly: [AGENTS.md](./AGENTS.md), [llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt). Point an agent at `https://github.com/nirholas/x402-otp-relay` and it has the context it needs.

## More from the same author

- [All repositories by nirholas](https://github.com/nirholas/nirholas#readme): the full catalog, grouped by topic
- [three.ws](https://three.ws): the platform for 3D AI agents with Solana wallets, a skill marketplace and x402 payments
- Questions or ideas: [open an issue](https://github.com/nirholas/x402-otp-relay/issues) or [start a discussion](https://github.com/nirholas/x402-otp-relay/discussions)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=nirholas/x402-otp-relay)](https://github.com/nirholas/x402-otp-relay/graphs/contributors)

<!-- /three.ws:growth -->

<!-- nirholas:watermark -->

---

<p align="center">
  Built by <a href="https://github.com/nirholas"><b>nirholas</b></a> · <a href="https://x.com/nichxbt">@nichxbt</a> · <a href="https://github.com/nirholas">github.com/nirholas</a>
</p>

<!-- /nirholas:watermark -->
