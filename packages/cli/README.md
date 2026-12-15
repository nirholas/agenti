# @agenti/cli

Wallets and payments for agents from the command line. It also turns a deployed smart contract into
an MCP server, and lists an x402-gated API so other agents can find it.

## Install

```bash
npm install -g @agenti/cli
# or run it without installing
npx @agenti/cli --help
```

## Set up an AI app

```bash
agenti mcp install claude-code    # or claude-desktop, cursor, codex
agenti mcp install cursor --daily 20 --per-payment 2
```

Adds the agenti MCP server to the app with a spending limit: $5 in any 24 hours and $1 per payment unless
you say otherwise. It starts without a wallet, so it can look things up but not pay, and the command never
writes a private key. Run it again to change the limits; anything else you added stays. `--dry-run` shows
the change first.

`--approve-over 2` makes payments of $2 or more wait for a person. To approve them, also set
`AGENTI_APPROVER_TOKEN`, see [Budget and approvals](../mcp#budget-and-approvals).

## Send

```bash
agenti wallet add my-agent
agenti send 5 USDC to 0x209693Bc6afc0C5328bA36FaF03C514EF312287C --from my-agent
agenti send 0.1 SOL to agent.sol --from my-agent
agenti send 20 USDT to agent.eth --chain arbitrum --dry-run
```

The CLI resolves the name, shows the amount, the address and the network, and asks before it sends.
The address you confirm is the address that is paid. It waits until the transfer is on chain, then
prints the explorer link.

The network is `base` unless you pass `--chain`, or `solana` when the recipient is a Solana address or
a `.sol` name. Your wallet pays the network fee, so it needs some of the chain's own coin.

| Option | Description |
| --- | --- |
| `--from <wallet>` | Wallet to send from. Optional when you have only one. |
| `--chain <chain>` | Network: `base`, `ethereum`, `arbitrum`, `polygon`, `solana` and the rest of the agenti registry. |
| `--dry-run` | Check everything and show the transfer without sending it. |
| `-y, --yes` | Send without asking. Required when there is no terminal. |

Exit codes: `0` sent, `1` not sent, `2` may have been sent but not confirmed. After a `2`, look up the
printed hash, or your balance if there is none, before you try again. Otherwise you may pay twice.

## Pay for an API

```bash
agenti pay https://api.example.com/report --max 0.10
agenti pay https://api.example.com/search --max 0.05 -d '{"q":"rates"}' -H 'Content-Type: application/json'
```

Requests the URL. If the server answers 402, the CLI shows the price, asks, pays, and prints the
response. `--max` is in dollars and defaults to 1. Only the price you were shown can be signed: if the
server raises it in between, nothing is paid. Prices in anything other than a stablecoin agenti knows
are refused.

`--dry-run` shows the price. `--print-header` signs the payment and prints the header without sending
it, for use in another HTTP client. Treat that header like cash until it expires.

## Balances

```bash
agenti balance                                  # your wallet, every mainnet
agenti balance agent.eth --chain base,arbitrum
agenti balance --json
```

A network that cannot be read is named and the exit code is 1. It is never shown as zero.

## Wallets and keys

```bash
agenti wallet add my-agent            # creates an EVM and a Solana key
agenti wallet add old-bot --import    # asks for keys you already have
agenti wallet list
```

- Wallets are files in `~/.agenti/wallets` (or `$AGENTI_HOME/wallets`). Private keys are encrypted with
  AES-256-GCM under a key derived from your passphrase with scrypt. Addresses stay readable.
- The CLI never prints a private key, and never takes one as an argument, because arguments end up in
  shell history and process lists.
- **Back up the file and the passphrase.** Without both, the funds cannot be recovered.
- Set `AGENTI_PASSPHRASE` to unlock a wallet in a script.
- Without `--from`, `AGENTI_EVM_PRIVATE_KEY` and `AGENTI_SOLANA_PRIVATE_KEY` are used when set, the same
  variables the MCP server reads.
- Public RPC endpoints are used by default and are rate limited. Set `AGENTI_RPC_BASE`,
  `AGENTI_RPC_SOLANA` and so on to use your own.

## Generate an MCP server from a contract

```bash
agenti generate 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 \
  --chain base \
  --name "USDC on Base" \
  --out ./usdc-mcp
```

The CLI fetches the verified ABI from [Sourcify](https://sourcify.dev) (no key
needed; a proxy contract resolves to the ABI of its implementation), falls back
to the Etherscan V2 API when `ETHERSCAN_API_KEY` is set, and also accepts a
local ABI file or a URL in place of the address. Each function becomes an MCP
tool with a typed schema, and overloaded functions get a suffix naming their
parameter types. Write functions simulate by default and need `PRIVATE_KEY`
to broadcast. It writes `server.ts`, `package.json` and `.env.example` into
`--out`.

| Option | Default | Description |
| --- | --- | --- |
| `--chain <chain>` | `mainnet` | `mainnet`, `base`, `arbitrum`, `optimism`, `polygon`, or `bsc`. |
| `--out <dir>` | `./contract-mcp` | Where to write the generated server. |
| `--name <name>` | `Contract_<first six address digits>` | Display name used in the tool descriptions. |
| `--rpc <url>` | public RPC for the chain | Custom RPC endpoint. |

Then run it (Node 22.18 or newer, which runs TypeScript directly):

```bash
cd usdc-mcp
npm install
node server.ts
```

It speaks MCP over stdio, so point any MCP client at `node server.ts`. Set
`RPC_URL` to use your own RPC endpoint instead of the public default.

An unverified contract has no published ABI, so `generate` fails with an error
rather than guess at the interface.

## Register a paid API

```bash
agenti register https://api.example.com \
  --name "Report Generator" \
  --description "Generates market reports, 0.10 USDC per call"
```

Lists an x402-gated endpoint on [x402scan](https://x402scan.com) so paying
agents can discover it. The URL must already be serving x402 payment
requirements; see [`@agenti/sdk`](../sdk) for the handler wrappers that produce
them.

## Related

- [`@agenti/sdk`](../sdk) gates the endpoint you are registering.
- [`@agenti/mcp`](../mcp) is the general-purpose wallet MCP server.
