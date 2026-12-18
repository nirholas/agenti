#!/usr/bin/env node
/**
 * agenti-conformance <command>
 *
 *   wallet                 the 14 spending-limit attacks on x402 wallets (default)
 *   seller                 attacks A1–A14 on paid HTTP routes
 *   mcp-seller             attacks A1–A14 on paid MCP tools
 *   facilitator            /supported, /verify and /settle checks on a facilitator
 *   reference-facilitator  run the reference facilitator on its own
 *
 * Exits 1 when any check fails.
 */
import { parseArgs } from 'node:util'
import { startReferenceFacilitator } from './x402/facilitator.js'
import { runFacilitatorSuite } from './x402/facilitator-suite.js'
import { parseRoute } from './x402/http.js'
import type { McpTarget, McpTool } from './x402/mcp.js'
import { formatReport, hasFailures, type ReportFormat } from './x402/report.js'
import { checkHttpSeller, checkMcpSeller, FACILITATOR_ENV, type CheckTargetOptions } from './x402/run.js'
import type { CheckResult } from './x402/types.js'

const HELP = `agenti-conformance: attack x402 wallets, sellers and facilitators

  agenti-conformance [wallet]
      Scores agenti and the official x402 client on 14 spending-limit attacks.

  agenti-conformance seller --url <base> --route "GET /path" [--route "POST /other"] [options]
      Starts a reference facilitator, points the seller at it and runs A1-A14
      over HTTP. With --start the seller is started for you, with
      ${FACILITATOR_ENV.join(', ')} and PORT set.
        --url <base>          seller base URL; may contain {port}
        --route <spec>        paid route, "METHOD /path?query" (repeatable; two
                              routes with different prices enable A11)
        --body <json>         request body for POST routes
        --start <command>     shell command that starts the seller
        --cwd <dir>           directory to run --start in
        --env KEY=VALUE       extra environment for --start (repeatable);
                              {port} and {facilitator} are filled in
        --facilitator-port N  fixed port for the reference facilitator, for a
                              seller you start yourself pointing at it
        --network <caip2>     networks the reference facilitator advertises
                              (repeatable; default: all it knows)

  agenti-conformance mcp-seller (--url <http url> | --stdio "<command>") --tool <name>[=<json args>] [options]
      The same attacks over MCP (transports-v2/mcp.md). --start, --env,
      --facilitator-port and --network work as for seller.

  agenti-conformance facilitator --url <base> [--network eip155:8453] [--settle] [--rpc eip155:8453=<url>]
      Checks a facilitator directly with real signatures over mainnet USDC
      domains and unfunded payers. --settle also calls /settle with payments
      that must fail. --header "Name: value" adds a header (e.g. an API key).

  agenti-conformance reference-facilitator [--port 4020]
      Runs the reference facilitator until interrupted.

Common options: --format text|markdown|json, --only A3,A4, --hang-ms 15000,
--blocked-payee 0x... (repeatable; fails R2 if advertised, on top of the built-in list),
--timeout-ms 30000, --start-timeout-ms 60000.`

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    url: { type: 'string' },
    route: { type: 'string', multiple: true },
    body: { type: 'string' },
    start: { type: 'string' },
    cwd: { type: 'string' },
    env: { type: 'string', multiple: true },
    'facilitator-port': { type: 'string' },
    network: { type: 'string', multiple: true },
    stdio: { type: 'string' },
    tool: { type: 'string', multiple: true },
    settle: { type: 'boolean' },
    rpc: { type: 'string', multiple: true },
    header: { type: 'string', multiple: true },
    port: { type: 'string' },
    format: { type: 'string' },
    only: { type: 'string' },
    'blocked-payee': { type: 'string', multiple: true },
    'hang-ms': { type: 'string' },
    'timeout-ms': { type: 'string' },
    'start-timeout-ms': { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
})

const command = positionals[0] ?? 'wallet'
const format = (values.format ?? 'text') as ReportFormat
const num = (v: string | undefined): number | undefined => (v === undefined ? undefined : Number(v))
const pairs = (list: string[] | undefined, sep: string): Record<string, string> =>
  Object.fromEntries((list ?? []).map((item) => {
    const at = item.indexOf(sep)
    if (at <= 0) throw new Error(`"${item}" should be NAME${sep}VALUE`)
    return [item.slice(0, at).trim(), item.slice(at + sep.length).trim()]
  }))

function targetOptions(): CheckTargetOptions {
  const hang = num(values['hang-ms'])
  const timeout = num(values['timeout-ms'])
  const startTimeout = num(values['start-timeout-ms'])
  const facilitatorPort = num(values['facilitator-port'])
  return {
    ...(values.start ? { start: values.start } : {}),
    ...(values.cwd ? { cwd: values.cwd } : {}),
    env: pairs(values.env, '='),
    ...(facilitatorPort !== undefined ? { facilitatorPort } : {}),
    ...(values.network ? { facilitator: { networks: values.network } } : {}),
    ...(startTimeout !== undefined ? { startTimeoutMs: startTimeout } : {}),
    suite: {
      ...(hang !== undefined ? { hangMs: hang } : {}),
      ...(timeout !== undefined ? { timeoutMs: timeout } : {}),
      ...(values.only ? { only: values.only.split(',').map((s) => s.trim()) } : {}),
      ...(values['blocked-payee'] ? { blockedPayees: values['blocked-payee'] } : {}),
    },
    onFacilitator: (f) => console.error(`reference facilitator: ${f.url}`),
  }
}

function report(title: string, results: CheckResult[]): void {
  console.log(formatReport(title, results, format))
  if (hasFailures(results)) process.exitCode = 1
}

async function main(): Promise<void> {
  if (values.help) {
    console.log(HELP)
    return
  }
  if (command === 'wallet') {
    // Loaded only here: the wallet suite needs @agenti/treasury built, the other commands do not.
    const { agentiAdapter, runSuite, scorecard, x402Adapter } = await import('./index.js')
    const runs = []
    for (const adapter of [agentiAdapter(), x402Adapter({ spendControls: true }), x402Adapter({ spendControls: false })]) {
      runs.push({ name: adapter.name, results: await runSuite(adapter) })
    }
    console.log(scorecard(runs))
    const failed = runs[0]!.results.filter((r) => r.status !== 'pass')
    for (const { id, status, attempts } of failed) {
      console.error(`\n${id}: ${status}`)
      for (const a of attempts) console.error(`  expected ${a.expected}, got ${a.actual}: ${a.detail}`)
    }
    if (failed.length > 0) process.exitCode = 1
    return
  }
  if (command === 'seller') {
    if (!values.url || !values.route?.length) throw new Error('seller needs --url and at least one --route')
    const routes = values.route.map((r) => parseRoute(r, values.body))
    report(`x402 seller conformance: ${values.url}`, await checkHttpSeller(values.url, routes, targetOptions()))
    return
  }
  if (command === 'mcp-seller') {
    if (!values.tool?.length || (!values.url && !values.stdio)) throw new Error('mcp-seller needs --url or --stdio, and at least one --tool')
    const tools: McpTool[] = values.tool.map((spec) => {
      const at = spec.indexOf('=')
      return at < 0 ? { name: spec } : { name: spec.slice(0, at), arguments: JSON.parse(spec.slice(at + 1)) as Record<string, unknown> }
    })
    let target: McpTarget
    if (values.url) target = { url: values.url }
    else {
      const parts = values.stdio!.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? []
      const [cmd, ...args] = parts.map((p) => p.replace(/^["']|["']$/g, ''))
      if (!cmd) throw new Error('--stdio needs a command')
      target = { command: cmd, args }
    }
    report(`x402 MCP seller conformance: ${values.url ?? values.stdio}`, await checkMcpSeller(target, tools, targetOptions()))
    return
  }
  if (command === 'facilitator') {
    if (!values.url) throw new Error('facilitator needs --url')
    const timeout = num(values['timeout-ms'])
    report(`x402 facilitator conformance: ${values.url}`, await runFacilitatorSuite({
      url: values.url,
      ...(values.network ? { networks: values.network } : {}),
      settle: values.settle === true,
      ...(values.rpc ? { rpcUrls: pairs(values.rpc, '=') } : {}),
      ...(values.header ? { headers: pairs(values.header, ':') } : {}),
      ...(timeout !== undefined ? { timeoutMs: timeout } : {}),
    }))
    return
  }
  if (command === 'reference-facilitator') {
    const port = num(values.port) ?? 4020
    const f = await startReferenceFacilitator({ port, ...(values.network ? { networks: values.network } : {}) })
    console.log(`reference facilitator listening on ${f.url} (simulated chain: nothing is broadcast)`)
    await new Promise<void>((resolve) => process.once('SIGINT', () => resolve()))
    await f.close()
    return
  }
  throw new Error(`Unknown command "${command}"\n\n${HELP}`)
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err)
  process.exitCode = 2
})
