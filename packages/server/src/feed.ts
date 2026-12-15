import { timingSafeEqual, createHash } from 'node:crypto'
import type { IncomingMessage, Server } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocket, WebSocketServer } from 'ws'
import type { Balance } from '@agenti/core'
import { getBalances, onAgentiEvent } from '@agenti/sdk'
import type { AgentiEvent } from '@agenti/sdk'

export const FEED_PROTOCOL = 'agenti.feed.v1'
const TOKEN_PREFIX = 'agenti.token.'

export interface FeedOptions {
  /** Secret every client must present. At least 24 characters. */
  token: string
  /** Browser origins that may connect, e.g. "https://ops.example.com". The server's own origin is always allowed. */
  allowedOrigins?: string[]
  /** Defaults to "/events". */
  path?: string
  /** Wallet whose balances are sent. Leave out to send events only. */
  wallet?: { evm: string; solana: string }
  /** How often balances are read while someone is connected. Defaults to 30 seconds, at least 5. */
  balanceIntervalMs?: number
  /** Replaces the SDK's balance reader. */
  readBalances?: (wallet: { evm: string; solana: string }) => Promise<Balance[]>
  /** Defaults to 50. */
  maxClients?: number
}

export type FeedMessage =
  | { type: 'hello'; history: AgentiEvent[]; wallet: { evm: string; solana: string } | null; ts: number }
  | { type: 'event'; event: AgentiEvent; ts: number }
  | { type: 'balances'; balances: Balance[]; ts: number }
  /** Balances could not be read. The previous ones are stale, not zero. */
  | { type: 'balance_error'; message: string; ts: number }

export interface Feed {
  readonly clients: number
  /** Reads and sends balances now. */
  refresh(): Promise<void>
  close(): Promise<void>
}

const HISTORY = 100
const MAX_BUFFERED = 1_000_000

function equalSecret(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())
}

/** Query strings and credentials in paid URLs can hold API keys, so only the origin and path leave the process. */
export function redactEvent(event: AgentiEvent): AgentiEvent {
  if (event.type !== 'pay') return event
  try {
    const url = new URL(event.url)
    return { ...event, url: `${url.origin}${url.pathname}` }
  } catch {
    return { ...event, url: '(unreadable URL)' }
  }
}

/**
 * Browsers cannot set headers on a WebSocket, so they pass the token as a
 * second subprotocol. It never goes in the URL, where it would end up in logs.
 */
function presentedToken(req: IncomingMessage): string | null {
  const auth = req.headers.authorization
  if (auth?.startsWith('Bearer ')) return auth.slice(7)
  const offered = (req.headers['sec-websocket-protocol'] ?? '').split(',').map((p) => p.trim()).find((p) => p.startsWith(TOKEN_PREFIX))
  return offered ? Buffer.from(offered.slice(TOKEN_PREFIX.length), 'base64url').toString('utf8') : null
}

function originAllowed(req: IncomingMessage, allowed: Set<string>): boolean {
  const origin = req.headers.origin
  if (origin === undefined) return true // Not a browser. The token still applies.
  if (allowed.has(origin.toLowerCase())) return true
  try { return new URL(origin).host === req.headers.host } catch { return false }
}

function reject(socket: Duplex, status: string): void {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
}

/** Subprotocols for a browser client: `new WebSocket(url, feedProtocols(token))`. */
export function feedProtocols(token: string): string[] {
  return [FEED_PROTOCOL, TOKEN_PREFIX + Buffer.from(token, 'utf8').toString('base64url')]
}

/** Adds the live feed to an HTTP server: every SDK event, plus balance updates. Read-only for clients. */
export function attachFeed(server: Server, options: FeedOptions): Feed {
  if (options.token.length < 24) throw new Error('The feed token must be at least 24 characters. Generate one with: openssl rand -hex 32')
  const path = options.path ?? '/events'
  const allowed = new Set((options.allowedOrigins ?? []).map((o) => new URL(o).origin.toLowerCase()))
  const maxClients = options.maxClients ?? 50
  const interval = Math.max(5_000, options.balanceIntervalMs ?? 30_000)
  const wallet = options.wallet
  const read = options.readBalances ?? ((w: { evm: string; solana: string }) => getBalances(w.evm, w.solana))

  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024, handleProtocols: (protocols) => (protocols.has(FEED_PROTOCOL) ? FEED_PROTOCOL : false) })
  const alive = new WeakSet<WebSocket>()
  const history: AgentiEvent[] = []
  let lastBalances: Extract<FeedMessage, { type: 'balances' }> | null = null
  let reading: Promise<void> | null = null

  const send = (client: WebSocket, message: FeedMessage): void => {
    if (client.readyState !== WebSocket.OPEN) return
    // A client that stopped reading would otherwise grow this process's memory.
    if (client.bufferedAmount > MAX_BUFFERED) { client.terminate(); return }
    client.send(JSON.stringify(message))
  }
  const broadcast = (message: FeedMessage): void => { for (const client of wss.clients) send(client, message) }

  const refresh = async (): Promise<void> => {
    if (!wallet) return
    reading ??= (async () => {
      try {
        const balances = await read(wallet)
        if (balances.length === 0) throw new Error('no balance could be read')
        lastBalances = { type: 'balances', balances, ts: Date.now() }
        broadcast(lastBalances)
      } catch {
        // RPC errors can contain keys from the endpoint URL, so the detail stays here.
        broadcast({ type: 'balance_error', message: 'Balances could not be read', ts: Date.now() })
      }
    })().finally(() => { reading = null })
    return reading
  }

  const unsubscribe = onAgentiEvent((raw) => {
    const event = redactEvent(raw)
    history.push(event)
    if (history.length > HISTORY) history.shift()
    broadcast({ type: 'event', event, ts: Date.now() })
    if (wss.clients.size > 0 && event.type !== 'balance' && event.type !== 'error' && event.type !== 'invoice') void refresh()
  })

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    socket.on('error', () => socket.destroy())
    if ((req.url ?? '').split('?')[0] !== path) return reject(socket, '404 Not Found')
    if (!originAllowed(req, allowed)) return reject(socket, '403 Forbidden')
    const token = presentedToken(req)
    if (token === null || !equalSecret(token, options.token)) return reject(socket, '401 Unauthorized')
    if (wss.clients.size >= maxClients) return reject(socket, '503 Service Unavailable')
    wss.handleUpgrade(req, socket, head, (client) => wss.emit('connection', client, req))
  }
  server.on('upgrade', onUpgrade)

  wss.on('connection', (client: WebSocket) => {
    alive.add(client)
    client.on('pong', () => alive.add(client))
    client.on('error', () => client.terminate())
    send(client, { type: 'hello', history: [...history], wallet: wallet ?? null, ts: Date.now() })
    if (lastBalances) send(client, lastBalances)
    void refresh()
  })

  const balanceTimer = setInterval(() => { if (wss.clients.size > 0) void refresh() }, interval)
  const pingTimer = setInterval(() => {
    for (const client of wss.clients) {
      if (!alive.has(client)) { client.terminate(); continue }
      alive.delete(client)
      client.ping()
    }
  }, 30_000)
  balanceTimer.unref()
  pingTimer.unref()

  return {
    get clients() { return wss.clients.size },
    refresh,
    async close() {
      unsubscribe()
      clearInterval(balanceTimer)
      clearInterval(pingTimer)
      server.off('upgrade', onUpgrade)
      for (const client of wss.clients) client.terminate()
      await new Promise<void>((resolve) => wss.close(() => resolve()))
    },
  }
}
