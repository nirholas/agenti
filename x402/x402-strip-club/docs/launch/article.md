# Building an x402 merchant that settles its own payments

*Draft for dev.to / Hashnode / a personal blog. About 1,400 words. Suggested
tags: x402, solana, webdev, ai. Cover image: `docs/media/banner.png`.*

---

HTTP has had a status code for payments since 1997. `402 Payment Required` was
"reserved for future use" for a quarter of a century. The x402 protocol finally
uses it: a server answers a request with a price, the client pays, and repeats
the request with proof of payment.

I wanted a demo of x402 that anyone understands in five seconds, so I built a
nightclub. It is a three.js scene in the browser with three dancers. Press
**Tip**, $0.001 in USDC moves on Solana, and the dancer you picked walks out and
performs for everyone in the room. AI agents can tip too. The whole thing is
open source: [x402 Strip Club](https://github.com/nirholas/x402-strip-club).

(It is a stylised, clothed dance game: rumba, hip hop, pole spins. No nudity.)

This post is about the part under the dance floor: a small Node server that
sells a resource over x402 and settles every payment itself, without a
facilitator.

## The flow in two requests

```sh
curl -i "https://club.example/api/x402/dance-tip?dancer=1&dance=rumba"
# HTTP/1.1 402 Payment Required
# PAYMENT-REQUIRED: <base64 JSON: scheme exact, network, USDC mint, amount 1000, payTo>
```

The decoded requirement says: pay exactly `1000` atomics of USDC (6 decimals, so
$0.001) on this Solana network to this address. The client signs a transaction
with one USDC `TransferChecked`, wraps it in a payment payload, and asks again:

```sh
curl -H "PAYMENT-SIGNATURE: $PAYMENT" "https://club.example/api/x402/dance-tip?dancer=1&dance=rumba"
# HTTP/1.1 200 OK
# PAYMENT-RESPONSE: <base64 JSON: success, transaction signature, payer>
# { "ticketId": "…", "dancer": "1", "dance": "rumba", "startsAt": "…", … }
```

That is the whole protocol from the buyer's side. Everything interesting happens
between the second request arriving and the `200` leaving.

## Why settle it yourself?

Most x402 setups hand the payload to a *facilitator*, a service that verifies and
submits the payment for you. That is convenient, but it is another account,
another dependency and another party in the money path. On Solana, the checks
are small enough to do in-process, and sending a transaction is one RPC call. So
the club does it all with Node built-ins plus `@solana/web3.js`, imported lazily
only where a transaction is built.

## Verification: decide offline first

Before the server touches the network, it decodes the transaction and checks
that it does nothing except pay the club. The rules, from
`server/x402/verify.mjs`:

- **Only allowed instructions.** Compute budget (`setComputeUnitLimit`,
  `setComputeUnitPrice`, each at most once), at most one idempotent creation of
  the recipient's token account, and exactly one `TransferChecked`. No address
  lookup tables, no System program (so no durable-nonce tricks), no multisig.
- **The exact payment.** The configured USDC mint, the associated token account
  of the club's wallet, the exact price, 6 decimals. Not "at least", exactly.
- **Bounded fees.** Compute units and the priority fee are capped. If the club
  sponsors fees, a unit price without a unit limit is refused, because the
  network's default limit would raise the sponsor's worst case.
- **Fee-payer isolation.** When the club pays the network fee, its fee-payer key
  must not appear in any instruction, so a buyer cannot make the sponsor sign a
  transfer of its own funds.
- **Signatures.** Every required signature except the sponsor's is checked with
  Ed25519, and the message must re-serialize to exactly the bytes that were
  signed.
- **Replay.** The transaction signature is reserved in the store before
  anything is sent, so two concurrent submissions of the same payment cannot
  both win.

Doing this offline matters for two reasons. A bad payment costs the server
nothing: no RPC call, no fee. And every rule is a unit test with a real signed
transaction, which is the project's rule for any change to the payment code.

## Settlement: simulate, send, confirm

Only a payment that passes every check is simulated, sent, re-sent every two
seconds and watched until it reaches `confirmed` or its blockhash expires (about
a minute). Then the tip is recorded and broadcast.

The awkward case is the middle one: the transaction was sent but the server did
not see it confirm in time. It may still land. The worst thing a client can do
then is sign a *new* payment, because now both might land. So the server keeps
the payment in a `timeout` state, and a repeat of the same request with the same
`PAYMENT-SIGNATURE` checks the chain again: it returns the ticket if the
transaction landed, or closes the payment if its blockhash expired. The browser
checkout's **Check again** button does exactly that and only offers a fresh
payment after a final failure.

## Making the payment visible

A settled tip is written to the store (memory, or Postgres with
`LISTEN/NOTIFY` for several instances) and pushed to every connected browser over
Server-Sent Events. Each client queues the routine on the right pole, the dancer
walks out from backstage and performs, and the feed and leaderboard update. The
point of the demo is that moment: a payment you can watch.

## Agents as customers

x402 was designed for software that pays, so the club treats agents as normal
customers.

- **Plain HTTP.** Any x402 client can tip with the two requests above.
  `examples/tip-agent.mjs` does it from a keypair in about a hundred lines.
- **MCP.** The package ships an MCP server with eight tools: `club_info`,
  `list_dancers`, `list_dances`, `recent_tips`, `leaderboard`,
  `get_payment_requirements`, `tip_dancer`, `pay_cover`.

Letting a model spend money needs guard rails, so the MCP server comes in two
forms. The **remote** endpoint (`/mcp` on every club) holds no keys and never
pays; it returns the 402 requirements instead. The **stdio** server, run on the
user's machine, can pay from an agent wallet, but:

- only in Circle USDC (the exact mint and decimals; an option merely labelled
  "USDC" is ignored),
- within a per-call cap (default 0.01 USDC) and a per-session cap (default 0.05),
- and a payment counts against the cap as soon as the signed transaction leaves
  the process, even if the club then refuses it, because the club holds a
  transaction it could still land.

For discovery, the club publishes `/.well-known/x402`, an OpenAPI 3.1 document
with `x-402` pricing per route, `llms.txt`, an MCP server card and an A2A agent
card. An agent pointed at the root URL can find everything else.

## Three ways to run it

- **Static demo.** `npm run build:static` produces a site where the API runs in
  the page and tips are simulated. Any static host works.
- **Demo server.** `npm start`: the real server, free tips, no wallet, no RPC.
- **x402 server.** `CLUB_PAYMENTS=x402 SOLANA_NETWORK=devnet CLUB_PAY_TO=<wallet> npm start`.
  Devnet USDC comes from Circle's faucet, so you can test real settlement without
  real money.

## What I would do differently

- Write the "sent but not confirmed" path first. It is where money is lost, and
  it shapes the client, the server and the agent.
- Treat agent spend caps as accounting, not as a check on the response: once a
  signed transaction has left the process, count it.
- Keep the payment code free of frameworks. Fewer moving parts made the
  verification rules easy to read and test.

The code is Apache-2.0: <https://github.com/nirholas/x402-strip-club>. The live
club runs at <https://three.ws/club>. Feedback on the verification rules is very
welcome.
