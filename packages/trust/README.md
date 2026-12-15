# @agenti/trust

Decide whether to pay an agent you have never met, and give others a reason to
pay yours: on-chain identity, wallet-signed discovery, reputation from real
payments, credentials, a public registry and one trust check that ties them
together.

## Install

```bash
npm install @agenti/trust
```

Not on npm yet. Until it is, use it from a clone of this repository
(`pnpm install && pnpm build`).

## Check an agent before paying it

```ts
import {
  assertTrusted, Blocklist, buildReputation, createPaymentVerifier,
  evaluateTrust, fetchAgentDocument, parseAccountId,
} from '@agenti/trust'
import { agenti } from '@agenti/sdk'

const { document, signed } = await fetchAgentDocument('https://agent.example')
const endpoint = document.payments.endpoints[0]!
const payTo = endpoint.accepts[0]!.payTo

// `reviews` are SignedReview objects you collected, from the agent or anyone else.
const verifyPayment = createPaymentVerifier({ rpcUrls: { 'eip155:8453': process.env.BASE_RPC_URL! } })
const { report, verified } = await buildReputation(payTo, reviews, verifyPayment)

const trust = evaluateTrust({
  subject: { wallets: [payTo], domain: 'agent.example' },
  blocklist: new Blocklist('./blocklist.json'),
  reputation: report,
  // Add payments the seller made, too: that is how money going in a circle shows up.
  payments: verified.map((v) => v.payment),
  documentSigned: signed,
})

assertTrusted(trust) // throws unless the verdict is "allow"
await agenti({ evm: { privateKey } }).pay(endpoint.url, { method: endpoint.method })
```

`trust.factors` lists every point and why it was given. The same inputs always
give the same answer, and no model is involved. An agent with no history gets
`review`, not `allow`.

| Verdict | Meaning |
|---|---|
| `allow` | Score of 70 or more, and nothing that needs a person |
| `review` | Not enough history, or something does not add up. Ask someone |
| `block` | On your blocklist, or a score under 25 |

## Identity

Registration and wallet linking live in `@agenti/sdk`:

```ts
import { registerAgent, linkAgentWallet, getAgentWallet } from '@agenti/sdk'

const { tokenId } = await registerAgent({ name: 'Quote agent', description: 'Quotes', evmPrivateKey, chain: 'base' })
await linkAgentWallet({ agentId: tokenId, chain: 'base', ownerPrivateKey: evmPrivateKey, walletPrivateKey })
await getAgentWallet(tokenId, 'base')
```

This package adds the ERC-8004 reputation and validation registries
(`giveFeedback`, `readFeedback`, `getFeedbackSummary`, `requestValidation`,
`respondToValidation`, `getValidationSummary`). Summaries make you name the
reviewers you trust, because anyone can leave feedback.

## Let others find and price your agent

```ts
import { Hono } from 'hono'
import { agentRegistration, buildAgentDocument, createWellKnownApp, evmSigner, signAgentDocument } from '@agenti/trust'

const document = await signAgentDocument(
  buildAgentDocument({
    card: { name: 'Quote agent', description: 'Quotes', url: 'https://agent.example', version: '1.0.0', capabilities: { extensions: [] } },
    routes: [{ path: '/quote', method: 'POST', payment: { amount: '10000', address: '0xYourWallet' } }],
    registrations: [agentRegistration(7n, 'base')],
  }),
  evmSigner(process.env.AGENT_KEY as `0x${string}`),
)

const app = new Hono().route('/', createWellKnownApp(document))
```

That serves `/.well-known/agent.json`, `agent-card.json`,
`agent-registration.json` and `x402`. `routes` takes the same list as
`withDiscoveryExpress` in the SDK.

`fetchAgentDocument` refuses plain http, private addresses, large bodies,
redirects to another site, and endpoints priced on someone else's site.

## Reputation

A buyer signs a review with the wallet that paid:

```ts
import { signReview, evmSigner } from '@agenti/trust'

const review = await signReview(
  { network: 'eip155:8453', transaction: '0x…', payee: '0xSeller', asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', outcome: 'fulfilled' },
  evmSigner(buyerKey),
)
```

`buildReputation` counts a review only when the signature matches the payer and
the chain shows that wallet paid that seller. The amount and date come from the
chain. Scores halve in weight every 30 days, and one wallet can hold at most a
quarter of the weight. If the chain cannot be read, it throws instead of scoring
without the reviews it could not check.

## DIDs and credentials

```ts
import { createDidResolver, issuePaymentCredential, verifyPaymentCredential, walletDid } from '@agenti/trust'

walletDid('0xYourWallet', 'eip155:8453') // did:pkh:eip155:8453:0xYourWallet
await createDidResolver().resolve('did:web:agent.example')

const jwt = await issuePaymentCredential({ key: { evmPrivateKey }, payments: verifiedPayments, expiresInSeconds: 7 * 86_400 })
const history = await verifyPaymentCredential(jwt, { verifyPayment })
```

Credentials are W3C Verifiable Credentials in JWT form, signed with ES256K-R (EVM)
or EdDSA (Solana). The signature proves which wallet is speaking. Verification
also checks every payment inside on chain.

## Run a registry

```ts
import { serve } from '@hono/node-server'
import { BAZAAR_URLS, createRegistryApp, importBazaar, ListingStore } from '@agenti/trust'

const { entries } = await importBazaar(BAZAAR_URLS.payai) // optional
serve({ fetch: createRegistryApp({ store: new ListingStore('./registry.json'), bazaar: () => entries }).fetch, port: 3500 })
```

| Route | What it does |
|---|---|
| `GET /search?q=&capability=&network=&maxPrice=0.01&signedOnly=true` | Find agents by words, capability, chain and price |
| `GET /listings/:id` | One listing with its signature |
| `POST /listings` | Publish or update. Body from `signListing` |
| `DELETE /listings/:id` | Remove. Body from `signRemoval` |

The agent's wallet signs each listing, so `RegistryClient` can check listings
without trusting the server. Entries imported from a bazaar are unsigned and
marked `source: "bazaar"`.

## Limits

- **Reputation can be bought.** A seller can pay itself from many wallets. The
  per-wallet cap and the round-trip, single-payer and burst checks raise the
  cost, they do not remove it. Use scores to choose, and spending limits to
  protect yourself.
- **Reviews are not collected for you.** You pass in the reviews. Nothing here
  crawls the chain for them.
- **USDC only.** Evidence counts USDC on Ethereum, Base, Arbitrum, Polygon and
  Solana. Pass `assets` to accept others. Test networks are off by default.
- **Key-held wallets only** for reviews, documents and listings. Smart account
  signatures (ERC-1271) work for `linkAgentWallet` and nowhere else.
- **Text in documents and listings is written by strangers.** Treat it as data
  when you show it to a model.
- **The registry store is one JSON file for one process**, and publishing is
  open to any wallet. Put a rate limit in front of a public one.
- **The ERC-8004 validation registry is deployed but its spec is still changing.**
