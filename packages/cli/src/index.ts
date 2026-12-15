#!/usr/bin/env node
import { Command } from 'commander'
import { runGenerate } from './commands/generate.js'
import { runRegister } from './commands/register.js'
import type { BalanceCommandOptions } from './commands/balance.js'
import type { McpInstallOptions } from './commands/mcp-install.js'
import type { PayCommandOptions } from './commands/pay.js'
import type { SendCommandOptions } from './commands/send.js'
import { runWalletAdd, runWalletList } from './commands/wallet.js'
import { Keystore } from './wallet/keystore.js'
import { terminal } from './wallet/prompt.js'
import type { Session } from './wallet/session.js'

const program = new Command()

program
  .name('agenti')
  .description('Agent wallets and payments, MCP servers from smart contract ABIs, and x402 API registration')
  .version('0.1.0')

program
  .command('generate <address>')
  .description('Fetch ABI for a contract and generate a ready-to-run MCP server')
  .option('--chain <chain>', 'EVM chain: mainnet, base, arbitrum, optimism, polygon, bsc', 'mainnet')
  .option('--out <dir>', 'Output directory for the generated server', './contract-mcp')
  .option('--name <name>', 'Human-readable contract name')
  .option('--rpc <url>', 'Custom RPC endpoint URL')
  .action(async (address: string, opts: { chain: string; out: string; name?: string; rpc?: string }) => {
    try {
      await runGenerate(address, opts)
    } catch (err) {
      console.error('Error:', (err as Error).message)
      process.exit(1)
    }
  })

program
  .command('register <url>')
  .description('Register an x402-gated API on x402scan')
  .option('--name <name>', 'Display name for the registered service')
  .option('--description <desc>', 'Short description of the service')
  .action(async (url: string, opts: { name?: string; description?: string }) => {
    try {
      await runRegister(url, opts)
    } catch (err) {
      console.error('Error:', (err as Error).message)
      process.exit(1)
    }
  })

/**
 * Runs a command with the real terminal and turns a failure into one line and exit code 1, or 2 when
 * money may have moved. Matched by name, because the SDK is not loaded for every command.
 */
async function run(command: (session: Session) => Promise<number | void> | void): Promise<void> {
  try {
    process.exitCode = (await command({ terminal, env: process.env, keystore: new Keystore() })) ?? 0
  } catch (err) {
    console.error('Error:', (err as Error).message)
    process.exitCode = (err as Error).name === 'TransferUnconfirmedError' ? 2 : 1
  }
}

// The payment commands load the SDK only when they run, so `--help` and `wallet list` stay fast.
const collect = (value: string, all: string[]): string[] => [...all, value]

const wallet = program.command('wallet').description('Create, import and list agent wallets')

wallet
  .command('add <name>')
  .description('Create a wallet, or store keys you already have with --import')
  .option('--import', 'Read existing keys from a hidden prompt or AGENTI_EVM_PRIVATE_KEY / AGENTI_SOLANA_PRIVATE_KEY')
  .action((name: string, opts: { import?: boolean }) => run((session) => runWalletAdd(session, name, opts)))

wallet
  .command('list')
  .description('Show stored wallets and their addresses')
  .action(() => run(runWalletList))

program
  .command('send <words...>')
  .usage('<amount> <token> to <address or name> [options]')
  .description('Send tokens, for example: agenti send 5 USDC to agent.eth --from my-agent')
  .option('--from <wallet>', 'Wallet to send from')
  .option('--chain <chain>', 'Network to send on (default: base, or solana for Solana recipients)')
  .option('--dry-run', 'Check everything and show the transfer without sending it')
  .option('-y, --yes', 'Send without asking')
  .action((words: string[], opts: SendCommandOptions) =>
    run(async (session) => (await import('./commands/send.js')).runSend(session, words, opts)),
  )

program
  .command('pay <url>')
  .description('Request a URL and pay if it answers 402 (x402)')
  .option('--max <dollars>', 'Most this request may cost', '1')
  .option('--from <wallet>', 'Wallet to pay from')
  .option('-X, --method <method>', 'HTTP method (default: GET, or POST with --data)')
  .option('-H, --header <header>', 'Request header, "Name: value". Repeatable', collect, [])
  .option('-d, --data <body>', 'Request body')
  .option('--dry-run', 'Show the price without paying')
  .option('--print-header', 'Sign and print the payment header without sending it')
  .option('-y, --yes', 'Pay without asking')
  .action((url: string, opts: PayCommandOptions) =>
    run(async (session) => (await import('./commands/pay.js')).runPay(session, url, opts)),
  )

program
  .command('balance [address]')
  .description('Show balances of a wallet, an address or a name')
  .option('--from <wallet>', 'Stored wallet to look up')
  .option('--chain <chains>', 'Comma-separated networks (default: every mainnet)')
  .option('--json', 'Print the full report as JSON')
  .action((address: string | undefined, opts: BalanceCommandOptions) =>
    run(async (session) => (await import('./commands/balance.js')).runBalance(session, address, opts)),
  )

program
  .command('mcp')
  .description('Set up the agenti MCP server')
  .command('install <app>')
  .description('Add agenti to claude-code, claude-desktop, cursor or codex, with a spending limit')
  .option('--daily <dollars>', 'Most the agent may spend in any 24 hours', '5')
  .option('--per-payment <dollars>', 'Most one payment may cost', '1')
  .option('--approve-over <dollars>', 'Ask a person for payments of this size or more')
  .option('--dry-run', 'Show what would change without changing it')
  .action((app: string, opts: McpInstallOptions) =>
    run(async ({ terminal: { out } }) => {
      const { defaultContext, runMcpInstall } = await import('./commands/mcp-install.js')
      return runMcpInstall(app, opts, defaultContext(out))
    }),
  )

await program.parseAsync()
