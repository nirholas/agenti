/**
 * One call per kind of target: start the reference facilitator, start the
 * seller with its facilitator URL pointed there (or use one already running),
 * run the suite, and clean up.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:net'
import { startReferenceFacilitator, type ReferenceFacilitator, type ReferenceFacilitatorOptions } from './facilitator.js'
import { httpTransport, type HttpRoute } from './http.js'
import { connectMcp, mcpTransport, type McpTarget, type McpTool } from './mcp.js'
import { runSellerSuite, type SellerSuiteOptions } from './seller-suite.js'
import type { CheckResult } from './types.js'

/** Environment variables a started seller gets, all set to the reference facilitator's URL. */
export const FACILITATOR_ENV = ['FACILITATOR_URL', 'X402_FACILITATOR_URL', 'AGENTI_FACILITATOR_URL'] as const

export interface StartedProcess {
  child: ChildProcess
  output(): string
  stop(): Promise<void>
}

/** A free TCP port on 127.0.0.1. */
export async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as { port: number }
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

/** Replaces {port} and {facilitator} in a string. */
export const fill = (s: string, values: { port?: number; facilitator: string }): string =>
  s.replace(/\{facilitator\}/g, values.facilitator).replace(/\{port\}/g, values.port === undefined ? '{port}' : String(values.port))

/**
 * Runs `command` in a shell with `env` added, and waits until `readyUrl`
 * answers anything over HTTP.
 */
export async function startProcess(command: string, env: Record<string, string>, readyUrl: string | undefined, timeoutMs = 60_000, cwd?: string): Promise<StartedProcess> {
  let out = ''
  const child = spawn(command, { shell: true, detached: process.platform !== 'win32', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], ...(cwd ? { cwd } : {}) })
  child.stdout?.on('data', (c: Buffer) => { out = (out + c.toString()).slice(-20_000) })
  child.stderr?.on('data', (c: Buffer) => { out = (out + c.toString()).slice(-20_000) })
  let exited: number | null | undefined
  child.once('exit', (code) => { exited = code })

  const stop = async (): Promise<void> => {
    if (exited !== undefined) return
    const gone = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    try {
      if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGTERM')
      else child.kill('SIGTERM')
    } catch {
      return
    }
    const timer = setTimeout(() => {
      try {
        if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL')
      } catch {
        // Already gone.
      }
    }, 5_000)
    await gone
    clearTimeout(timer)
  }

  if (readyUrl) {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      if (exited !== undefined) throw new Error(`"${command}" exited with code ${exited} before ${readyUrl} answered:\n${out}`)
      try {
        await fetch(readyUrl, { signal: AbortSignal.timeout(2_000) })
        break
      } catch {
        if (Date.now() > deadline) {
          await stop()
          throw new Error(`${readyUrl} did not answer within ${timeoutMs / 1000} s of starting "${command}":\n${out}`)
        }
        await new Promise((r) => setTimeout(r, 300))
      }
    }
  }
  return { child, output: () => out, stop }
}

export interface CheckTargetOptions {
  /** Shell command that starts the seller. {port} and {facilitator} are filled in. Omit when the seller is already running. */
  start?: string
  cwd?: string
  /** Extra environment for the started seller. {port} and {facilitator} are filled in. */
  env?: Record<string, string>
  /** Port for the reference facilitator. Fixed when the seller is started separately and needs a known URL. */
  facilitatorPort?: number
  facilitator?: Omit<ReferenceFacilitatorOptions, 'port'>
  suite?: SellerSuiteOptions
  startTimeoutMs?: number
  /** Called with the reference facilitator's URL before anything starts. */
  onFacilitator?: (f: ReferenceFacilitator) => void
}

async function withTarget<T>(urlTemplate: string, options: CheckTargetOptions, run: (url: string, f: ReferenceFacilitator) => Promise<T>): Promise<T> {
  const facilitator = await startReferenceFacilitator({ ...options.facilitator, ...(options.facilitatorPort ? { port: options.facilitatorPort } : {}) })
  options.onFacilitator?.(facilitator)
  const needsPort = /\{port\}/.test(`${urlTemplate} ${options.start ?? ''} ${Object.values(options.env ?? {}).join(' ')}`)
  const port = needsPort ? await freePort() : undefined
  const values = { facilitator: facilitator.url, ...(port !== undefined ? { port } : {}) }
  const url = fill(urlTemplate, values)
  let started: StartedProcess | undefined
  try {
    if (options.start) {
      const env: Record<string, string> = Object.fromEntries(FACILITATOR_ENV.map((k) => [k, facilitator.url]))
      if (port !== undefined) env['PORT'] = String(port)
      for (const [k, v] of Object.entries(options.env ?? {})) env[k] = fill(v, values)
      started = await startProcess(fill(options.start, values), env, new URL(url).origin, options.startTimeoutMs, options.cwd)
    }
    return await run(url, facilitator)
  } finally {
    await started?.stop()
    await facilitator.close()
  }
}

/** Runs A1–A14 against paid HTTP routes. */
export async function checkHttpSeller(url: string, routes: HttpRoute[], options: CheckTargetOptions = {}): Promise<CheckResult[]> {
  return withTarget(url, options, (base, f) => runSellerSuite(httpTransport(base, routes), f, options.suite))
}

/**
 * Runs A1–A14 against paid MCP tools, over Streamable HTTP (`{ url }`, which
 * may contain {port}) or stdio (`{ command }`: the server is started by the
 * client with the facilitator variables set).
 */
export async function checkMcpSeller(target: McpTarget, tools: McpTool[], options: CheckTargetOptions = {}): Promise<CheckResult[]> {
  // Over stdio the MCP client starts the server itself, so there is nothing else to start.
  const { start, ...rest } = options
  const viaUrl = 'url' in target
  return withTarget(viaUrl ? target.url : 'http://stdio.invalid', viaUrl && start ? { ...rest, start } : rest, async (url, f) => {
    const resolved: McpTarget = 'url' in target
      ? { ...target, url }
      : {
          ...target,
          command: fill(target.command, { facilitator: f.url }),
          ...(target.args ? { args: target.args.map((a) => fill(a, { facilitator: f.url })) } : {}),
          env: {
            ...Object.fromEntries(FACILITATOR_ENV.map((k) => [k, f.url])),
            ...Object.fromEntries(Object.entries({ ...options.env, ...target.env }).map(([k, v]) => [k, fill(v, { facilitator: f.url })])),
          },
        }
    const client = await connectMcp(resolved)
    const transport = mcpTransport(client, tools)
    try {
      return await runSellerSuite(transport, f, options.suite)
    } finally {
      await transport.close?.()
    }
  })
}
