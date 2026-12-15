import { mkdtempSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { configPath, runMcpInstall, type McpInstallContext } from '../commands/mcp-install.js'

const limits = { daily: '5', perPayment: '1' }
const setup = (over: Partial<McpInstallContext> = {}) => {
  const lines: string[] = []
  const ran: string[][] = []
  const home = mkdtempSync(join(tmpdir(), 'agenti-install-'))
  const context: McpInstallContext = {
    platform: 'linux', home, dataDir: join(home, 'data'), server: { command: '/usr/bin/node', args: ['/repo/bin.js'] },
    out: (line) => lines.push(line), run: (command, args) => { ran.push([command, ...args]); return 0 }, ...over,
  }
  return { context, lines, ran }
}
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))

describe('agenti mcp install', () => {
  it('adds the server with a budget and no key, and keeps other servers', () => {
    const { context, lines } = setup()
    const path = configPath('cursor', context)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'x' } } }))
    expect(runMcpInstall('cursor', limits, context)).toBe(0)
    const config = read(path)
    expect(config.theme).toBe('dark')
    expect(config.mcpServers.other).toEqual({ command: 'x' })
    expect(JSON.parse(config.mcpServers.agenti.env.AGENTI_BUDGET)).toEqual({ dailyLimitUsd: '5', perPaymentMaxUsd: '1' })
    expect(Object.keys(config.mcpServers.agenti.env)).toEqual(['AGENTI_BUDGET', 'AGENTI_DATA_DIR'])
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(lines.join('\n')).toMatch(/read but not pay/)
  })

  it('keeps a key the owner added when it runs again', () => {
    const { context } = setup()
    const path = configPath('claude-desktop', context)
    runMcpInstall('claude-desktop', limits, context)
    const config = read(path)
    config.mcpServers.agenti.env.AGENTI_EVM_PRIVATE_KEY = '0xkey'
    writeFileSync(path, JSON.stringify(config))
    runMcpInstall('claude-desktop', { ...limits, daily: '9', approveOver: '0.5' }, context)
    const { env } = read(path).mcpServers.agenti
    expect(env.AGENTI_EVM_PRIVATE_KEY).toBe('0xkey')
    expect(JSON.parse(env.AGENTI_BUDGET)).toEqual({ dailyLimitUsd: '9', perPaymentMaxUsd: '1', approvalThresholdUsd: '0.5' })
  })

  it('never writes over a file it cannot read', () => {
    const { context } = setup()
    const path = configPath('cursor', context)
    mkdirSync(dirname(path), { recursive: true })
    for (const broken of ['{ // comment\n}', '[]', '{"mcpServers":[]}']) {
      writeFileSync(path, broken)
      expect(() => runMcpInstall('cursor', limits, context)).toThrow(/nothing was written/)
      expect(readFileSync(path, 'utf8')).toBe(broken)
    }
  })

  it('uses the app\'s own command for Claude Code and Codex', () => {
    const { context, ran } = setup()
    runMcpInstall('claude-code', limits, context)
    runMcpInstall('codex', limits, context)
    expect(ran[0]!.slice(0, 6)).toEqual(['claude', 'mcp', 'add', '--scope', 'user', 'agenti'])
    expect(ran[1]!.slice(0, 5)).toEqual(['codex', 'mcp', 'add', 'agenti', '--env'])
    expect(ran[1]!.slice(-3)).toEqual(['--', '/usr/bin/node', '/repo/bin.js'])
  })

  it('prints the command when the app is not installed, and passes on its failure', () => {
    const missing = setup({ run: () => null })
    expect(runMcpInstall('codex', limits, missing.context)).toBe(1)
    expect(missing.lines.join('\n')).toContain('codex mcp add agenti')
    expect(runMcpInstall('claude-code', limits, setup({ run: () => 3 }).context)).toBe(3)
  })

  it('changes nothing on a dry run and refuses bad input', () => {
    const { context, ran } = setup()
    runMcpInstall('claude-code', { ...limits, dryRun: true }, context)
    runMcpInstall('cursor', { ...limits, dryRun: true }, context)
    expect(ran).toEqual([])
    expect(() => readFileSync(configPath('cursor', context))).toThrow()
    expect(() => runMcpInstall('vim', limits, context)).toThrow(/Unknown app/)
    expect(() => runMcpInstall('cursor', { ...limits, daily: 'lots' }, context)).toThrow(/--daily/)
  })
})
