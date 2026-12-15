/**
 * Adds the agenti MCP server to an AI app. The app list, config locations and
 * "never write over a file we cannot parse" rule are adapted from
 * vAPI-Network/vapi-network (Apache-2.0), `packages/cli/src/commands/mcp/mcp-install.ts`.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const APPS = ['claude-code', 'claude-desktop', 'cursor', 'codex'] as const
export type App = (typeof APPS)[number]

export interface McpInstallOptions {
  daily: string
  perPayment: string
  approveOver?: string
  dryRun?: boolean
}

export interface McpInstallContext {
  platform: NodeJS.Platform
  home: string
  /** Windows only. */
  appData?: string | undefined
  /** Directory for the spending records. */
  dataDir: string
  server: { command: string; args: string[] }
  out: (line: string) => void
  /** Runs an app's own command. Returns its exit code, or null when it is not installed. */
  run: (command: string, args: string[]) => number | null
}

interface ServerEntry {
  command: string
  args: string[]
  env: Record<string, string>
}

export function defaultContext(out: (line: string) => void): McpInstallContext {
  const home = homedir()
  return {
    platform: process.platform,
    home,
    appData: process.env['APPDATA'],
    dataDir: join(process.env['AGENTI_HOME'] ?? join(home, '.agenti'), 'mcp'),
    server: findServer(),
    out,
    run(command, args) {
      const result = spawnSync(command, args, { stdio: 'inherit' })
      return result.error ? null : result.status
    },
  }
}

/** In a clone, run the built server next to this package. Installed from npm, let npx fetch it. */
function findServer(): McpInstallContext['server'] {
  const local = fileURLToPath(new URL('../../mcp/dist/bin.js', import.meta.url))
  // Desktop apps often start without the shell's PATH, so name this Node by its full path.
  if (existsSync(local)) return { command: process.execPath, args: [local] }
  if (fileURLToPath(import.meta.url).includes('node_modules')) return { command: 'npx', args: ['-y', '@agenti/mcp'] }
  throw new Error(`The MCP server is not built (${local}). Run: pnpm build`)
}

export function runMcpInstall(app: string, options: McpInstallOptions, context: McpInstallContext): number {
  if (!(APPS as readonly string[]).includes(app)) throw new Error(`Unknown app "${app}". Choose ${APPS.join(', ')}.`)
  const budget: Record<string, string> = { dailyLimitUsd: dollars(options.daily, '--daily'), perPaymentMaxUsd: dollars(options.perPayment, '--per-payment') }
  if (options.approveOver !== undefined) budget['approvalThresholdUsd'] = dollars(options.approveOver, '--approve-over')
  const entry: ServerEntry = { ...context.server, env: { AGENTI_BUDGET: JSON.stringify(budget), AGENTI_DATA_DIR: context.dataDir } }

  const code = app === 'claude-code' || app === 'codex'
    ? installWithCommand(app, entry, options, context)
    : installInFile(configPath(app as 'claude-desktop' | 'cursor', context), entry, options, context)
  if (code !== 0 || options.dryRun) return code

  context.out('')
  context.out(`Limits: $${budget['dailyLimitUsd']} in any 24 hours, $${budget['perPaymentMaxUsd']} per payment.`)
  if (options.approveOver !== undefined) {
    context.out(`Payments of $${options.approveOver} or more wait for you. To approve them, also set AGENTI_APPROVER_TOKEN, then open http://127.0.0.1:3403.`)
  }
  context.out('Restart the app, then ask:"What does Bitcoin cost right now?"')
  context.out('No wallet is connected yet, so it can read but not pay. To let it pay, add AGENTI_EVM_PRIVATE_KEY or')
  context.out('AGENTI_SOLANA_PRIVATE_KEY to the same env settings, with a wallet that holds only what it may spend.')
  return 0
}

function dollars(value: string, flag: string): string {
  if (!/^\d+(\.\d{1,6})?$/.test(value)) throw new Error(`${flag} must be a dollar amount such as 5 or 0.50`)
  return value
}

export function configPath(app: 'claude-desktop' | 'cursor', { platform, home, appData }: McpInstallContext): string {
  if (app === 'cursor') return join(home, '.cursor', 'mcp.json')
  const file = ['Claude', 'claude_desktop_config.json']
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', ...file)
  if (platform !== 'win32') return join(home, '.config', ...file)
  if (!appData) throw new Error('APPDATA is not set, so the Claude Desktop settings cannot be found')
  return join(appData, ...file)
}

/** Claude Code and Codex have their own command for this, which knows where their settings live. */
function installWithCommand(app: 'claude-code' | 'codex', entry: ServerEntry, options: McpInstallOptions, context: McpInstallContext): number {
  const env = Object.entries(entry.env).map(([key, value]) => `${key}=${value}`)
  const [command, args] =
    app === 'codex'
      ? ['codex', ['mcp', 'add', 'agenti', ...env.flatMap((pair) => ['--env', pair]), '--', entry.command, ...entry.args]]
      : ['claude', ['mcp', 'add', '--scope', 'user', 'agenti', ...env.flatMap((pair) => ['-e', pair]), '--', entry.command, ...entry.args]]
  const line = [command, ...args].map(quote).join(' ')
  if (options.dryRun) {
    context.out(line)
    return 0
  }
  const code = context.run(command, args)
  if (code === null) {
    context.out(`Could not start "${command}". Install it, or run this yourself:\n${line}`)
    return 1
  }
  if (code !== 0) context.out(`"${command}" exited with code ${code}. If agenti is already set up there, run "${command} mcp remove agenti" first.`)
  return code
}

function installInFile(path: string, entry: ServerEntry, options: McpInstallOptions, context: McpInstallContext): number {
  const config = readConfig(path)
  const servers = config['mcpServers'] ?? {}
  if (!isRecord(servers)) throw new Error(`${path} has an invalid mcpServers value. Fix it by hand; nothing was written.`)
  const previous = servers['agenti']
  // Keep what the owner added, such as a key. Only the limits and the server path are ours to change.
  const kept = isRecord(previous) && isRecord(previous['env']) ? previous['env'] : {}
  config['mcpServers'] = { ...servers, agenti: { ...entry, env: { ...kept, ...entry.env } } }

  if (options.dryRun) {
    context.out(`Would write to ${path}:`)
    context.out(JSON.stringify({ mcpServers: { agenti: entry } }, null, 2))
    return 0
  }
  mkdirSync(dirname(path), { recursive: true })
  const temp = `${path}.agenti.tmp`
  // Owner-only, because this file is where a private key may be added.
  writeFileSync(temp, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 })
  renameSync(temp, path)
  context.out(`${previous === undefined ? 'Added agenti to' : 'Updated agenti in'} ${path}`)
  return 0
}

function readConfig(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {}
  let config: unknown
  try {
    const text = readFileSync(path, 'utf8')
    config = text.trim() ? JSON.parse(text) : {}
  } catch {
    throw new Error(`${path} is not valid JSON. Fix it by hand; nothing was written.`)
  }
  if (!isRecord(config)) throw new Error(`${path} must contain a JSON object. Fix it by hand; nothing was written.`)
  return config
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function quote(value: string): string {
  return /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`
}
