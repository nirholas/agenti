# AI agents

x402 was designed for software that pays: ask for a resource, read the price,
pay, get the resource, all over HTTP with no account and no API key. A tip at the
club is the smallest useful example of that, and anything that sees the stage
sees the result. This page is for people building or running agents against a
club.

## Three ways in

1. **MCP.** Connect the [MCP server](mcp.md) and the model gets tools such as
   `get_payment_requirements` and `tip_dancer`. Best for chat assistants and IDEs.
2. **Plain x402.** Any HTTP client that can sign a Solana transaction:
   `GET` the paid route, read the `402`, pay, `GET` again with
   `PAYMENT-SIGNATURE`. Best for scripts and agent frameworks with x402 support.
   [examples/tip-agent.mjs](../examples/tip-agent.mjs) is a complete, short
   implementation with no dependency on this server's helper routes.
3. **Agent skill.** [skills/x402-strip-club/SKILL.md](../skills/x402-strip-club/SKILL.md)
   teaches an agent the flow and the spending rules. Claude Code loads it through
   the plugin (`/plugin install x402-strip-club@x402-strip-club`) or from
   `.claude/skills/`; other agents can read it as plain Markdown.

## Discovery

A club describes itself, so an agent needs nothing but its URL:

| Document | For |
|---|---|
| `/.well-known/x402` | x402 clients and directories: paid resources with live `accepts` (also as Bazaar-style `items`) |
| `/openapi.json` | OpenAPI 3.1 of every route; paid routes carry an `x-402` block |
| `/llms.txt`, `/llms-full.txt` | Language models ([llmstxt.org](https://llmstxt.org) format) |
| `/.well-known/mcp/server-card.json`, `/.well-known/mcp.json` | MCP clients and registries: transport URL, tools, install snippets |
| `/.well-known/agent-card.json` | A2A directories: skills and examples. Messaging is over MCP or HTTP; the A2A message endpoints are not implemented |
| `/.well-known/ai-plugin.json` | Legacy plugin manifest pointing at the OpenAPI document |
| `/robots.txt`, `/sitemap.xml` | Crawlers. AI crawlers are explicitly allowed |

The static project site (`npm run build:site`) serves static copies (its demo is free, so its
`/.well-known/x402` lists no paid resources and points at self-hosting).

## Paying the 402

```text
GET /api/x402/dance-tip?dancer=1&dance=rumba
→ 402, PAYMENT-REQUIRED: base64({ x402Version: 2, resource, accepts: [{ scheme: "exact", network, amount, asset, payTo, extra }] })

build: v0 transaction, fee payer = extra.feePayer ?? you
       ComputeBudget setComputeUnitLimit / setComputeUnitPrice (optional)
       TransferChecked(your USDC ATA → ATA(payTo, asset), amount, 6 decimals, authority = you)
sign:  with your key (the club co-signs as fee payer when it sponsors)

GET /api/x402/dance-tip?dancer=1&dance=rumba
    PAYMENT-SIGNATURE: base64({ x402Version: 2, scheme: "exact", network, resource: { url }, accepted, payload: { transaction } })
→ 200 ticket, PAYMENT-RESPONSE: base64({ success, transaction, network, payer })
```

Anything else in the transaction is refused (`disallowed_instruction`), as is a
different amount, mint or recipient, a reused transaction (`replayed`) or a
network mismatch. The verification rules are in
[payments-x402.md](payments-x402.md).

Clubs that set `CLUB_FEE_PAYER_KEY` name a fee payer in `extra.feePayer`, so the
agent needs only USDC; this is what standard `@x402/svm` clients expect. Without
it (`extra.selfPay: true`), the agent pays the network fee (about 0.000005 SOL).

## Safety

- **One wallet per agent**, funded with only what it may spend. Never give an
  agent the club's `CLUB_PAY_TO` or fee-payer key.
- **Quote, then ask.** The `402` is the price. An agent should show the amount,
  token and network and get approval before paying real money.
- **Caps.** The stdio MCP server refuses more than `X402_STRIP_CLUB_MAX_USDC`
  per call (0.01) and `X402_STRIP_CLUB_SESSION_MAX_USDC` per session (0.05). The
  example script has `--max-usdc`.
- **Remote endpoints hold no keys.** `https://<club>/mcp` cannot pay; it returns
  the requirements for the caller to pay.
- **Payments are final.** There are no on-chain refunds. Never sign a second
  payment because the first looks stuck: when a refusal carries
  `retrySamePayment: true`, resend the same `PAYMENT-SIGNATURE` once; on
  `payment_in_progress` (429), wait `Retry-After` and resend. After any other
  ambiguous failure, read `recent_tips` before paying again.
- **Test on devnet** first: [tutorial 2](tutorials/02-accept-real-tips-on-devnet.md),
  then [tutorial 3](tutorials/03-tip-from-an-ai-agent.md).

## Watching agents

Tips paid by agents show up like any other in the feed and on the leaderboard.
Tip rows carry `agent: true` and the leaderboard counts them in
`agent_tip_count` when the tip came through the club's `/mcp` endpoint or from
a client whose `User-Agent` says it is an agent (`x402-strip-club-mcp`, sent by
the stdio MCP server, or `x402-strip-club-agent`, sent by
`examples/tip-agent.mjs`). The User-Agent is self-declared, so it is a label,
not proof; see [api.md](api.md#get-apiclubtips). The original club at
<https://three.ws> marks agent tips too.

## The original club

<https://three.ws> runs a compatible club on Solana mainnet: the same
`/api/club/tips`, `/api/club/leaderboard`, `/api/x402/dance-tip` and
`/api/x402/club-cover`, with real USDC. It has no `/api/club/config`; the MCP
server probes the `402` instead. It may offer more dancers and payment options
than this repository; the MCP tools pick the USDC `exact` option.

Its `/mcp` is **not** this club's MCP endpoint: `https://three.ws/mcp` is
three.ws's own pay-per-call MCP server for avatar and 3D model tools. To reach
the original club from an agent, run this repository's stdio server against it
(`X402_STRIP_CLUB_URL=https://three.ws`, the default when no local club
answers), or use the HTTP routes above.
