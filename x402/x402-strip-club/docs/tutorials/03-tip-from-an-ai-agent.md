# 3. Tip from an AI agent

x402 was made for software that pays: an agent asks for a resource, reads the
price, pays and gets the resource, all over HTTP. In this tutorial a Node script
pays for a dance the way an agent would, and you see how an agent finds out what
the club sells.

## Before you start

- Tutorial 2 done: the club runs in x402 mode on devnet.
- `npm install` has run (the example uses `@solana/web3.js` and `@solana/spl-token`
  from the project).

## Step 1: give the agent a wallet

Agents should have their own wallet with a small balance, never your main one.

```sh
node --input-type=module -e "
import { Keypair } from '@solana/web3.js';
import { writeFileSync } from 'node:fs';
const kp = Keypair.generate();
writeFileSync('agent.json', JSON.stringify([...kp.secretKey]), { mode: 0o600 });
console.log(kp.publicKey.toBase58());
"
```

Fund the printed address with devnet SOL (<https://faucet.solana.com>) and
devnet USDC (<https://faucet.circle.com>).

## Step 2: let the agent discover the club

An agent does not need docs. The club describes itself:

```sh
curl -s localhost:8787/.well-known/x402
curl -s localhost:8787/llms.txt
```

`/.well-known/x402` lists the paid resources with their current prices and
payment requirements. `/openapi.json` describes the whole API, and `llms.txt` is
a plain-language guide for language models.

## Step 3: read the price without paying

```sh
node examples/tip-agent.mjs --url http://localhost:8787 --dancer 1 --dance rumba --dry-run
```

The script asks for the dance, receives the `402` and prints the requirements:
network, amount, recipient and whether the server sponsors the fee. Nothing is
signed.

## Step 4: pay

```sh
node examples/tip-agent.mjs --url http://localhost:8787 --keypair ./agent.json --dancer 1 --dance rumba
```

The script:

1. Requests the dance and gets `402` with `PAYMENT-REQUIRED`.
2. Builds a transaction with a single USDC `TransferChecked` to the club. If the
   `402` names a fee payer, that address pays the fee; otherwise the agent does.
3. Signs it with the agent's key.
4. Repeats the request with the `PAYMENT-SIGNATURE` header.
5. Prints the ticket and a Solscan link from the `PAYMENT-RESPONSE` header.

If you have the club open in a browser, the dancer performs the moment the
payment settles. The tip appears in the feed like any other.

Other options:

| Option | Effect |
|---|---|
| `--cover` | Pay the cover charge instead of a dance and print the door pass |
| `--max-usdc 0.01` | Refuse to pay more than this (default `0.05`); an agent should always have a ceiling |
| `--rpc <url>` | RPC used for the mint lookup and the blockhash (default: the network's public endpoint) |
| `--use-checkout` | Let the club build the transaction (`POST /api/x402-checkout`), as the browser does |

Against a club in demo mode the first request already returns the ticket and the
script says that nothing was paid.

Read [examples/tip-agent.mjs](../../examples/tip-agent.mjs): it is short and has
no dependency on this server's helper routes, so it works against any x402
server that uses the Solana `exact` scheme.

## Step 5: give an agent the skill

[skills/x402-strip-club/SKILL.md](../../skills/x402-strip-club/SKILL.md) is an agent
skill: instructions an agent loads when it needs to use the club. It tells the
agent how to discover the club, how to quote the price, and that it must get
your approval before it spends anything. Copy the folder into your agent's skills
directory (for Claude Code, `.claude/skills/`), or install the Claude Code plugin,
which bundles the skill and the MCP server:

```text
/plugin marketplace add nirholas/x402-strip-club
/plugin install x402-strip-club@x402-strip-club
```

## Step 6: tip through MCP

The same payment, as a tool call. Start the stdio MCP server with the agent's
wallet and a spend cap, pointed at your club:

```sh
X402_STRIP_CLUB_URL=http://localhost:8787 X402_STRIP_CLUB_KEYPAIR=./agent.json \
X402_STRIP_CLUB_MAX_USDC=0.001 npx -y -p x402-strip-club x402-strip-club-mcp
```

Register that command in your MCP client ([setup for every client](../mcp.md#client-setup))
and ask: "quote a rumba for dancer 1, then tip it". The model calls
`get_payment_requirements`, asks you to confirm, then `tip_dancer`.

## Keeping agents safe

- Give each agent its own wallet with only what it may spend.
- Read the price before paying. The `402` is the price; an agent should refuse
  amounts above what you approved.
- Payments are final. There are no refunds on-chain.

## What you learned

- x402 lets a script pay for an HTTP resource with no account and no API key.
- `/.well-known/x402`, `/openapi.json` and `/llms.txt` let agents find and
  understand the club.
- The example agent works with any Solana `exact` x402 server.

Next: [deploy with Docker and Postgres](04-deploy-with-docker-and-postgres.md).
