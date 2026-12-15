import { randomBytes } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { html } from 'hono/html'
import { ApprovalError, type Approval, type ApprovalQueue } from './approvals.js'
import { secretEquals } from './canonical.js'
import { formatMicros } from './money.js'

export interface ApprovalServerOptions {
  queue: ApprovalQueue
  /** Token per person who may approve, keyed by the name written to the record. */
  approvers: Record<string, string>
  /** Token per agent that may ask. An agent token can never approve. */
  agents: Record<string, string>
  /** Set true behind HTTPS so the login cookie is only sent over TLS. Default true. */
  secureCookies?: boolean
  now?: () => number
}

const SESSION_MS = 8 * 60 * 60 * 1000
const COOKIE = 'agenti_approver'

/**
 * A small page and JSON API for approvals.
 *
 * Agents: POST /requests and GET /requests/:id, with their own bearer token.
 * People: open /, sign in with their token, then approve or deny. The same
 * actions work as JSON with a bearer token.
 */
export function createApprovalServer(options: ApprovalServerOptions): Hono {
  for (const [name, token] of [...Object.entries(options.approvers), ...Object.entries(options.agents)]) {
    if (token.length < 16) throw new Error(`The token for "${name}" must be at least 16 characters`)
  }
  const agentTokens = Object.values(options.agents)
  if (Object.values(options.approvers).some((t) => agentTokens.includes(t))) {
    throw new Error('An agent and an approver cannot share a token: the agent could approve its own spending')
  }

  const app = new Hono()
  const now = options.now ?? Date.now
  const sessions = new Map<string, { approver: string; csrf: string; expiresAt: number }>()

  const who = (tokens: Record<string, string>, given: string | undefined): string | undefined => {
    let match: string | undefined
    if (given) for (const [name, token] of Object.entries(tokens)) if (secretEquals(token, given)) match = name
    return match
  }
  const bearer = (c: Context): string | undefined => /^Bearer (.+)$/.exec(c.req.header('authorization') ?? '')?.[1]
  const sessionOf = (c: Context) => {
    const session = sessions.get(getCookie(c, COOKIE) ?? '')
    return session && session.expiresAt > now() ? session : undefined
  }
  const fail = (c: Context, err: unknown): Response => {
    if (!(err instanceof ApprovalError)) throw err
    const status = err.code === 'not_found' ? 404 : err.code === 'invalid' ? 400 : 409
    return c.json({ error: err.code, message: err.message }, status)
  }

  app.use('*', async (c, next) => {
    await next()
    c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'no-referrer')
    c.header('Cache-Control', 'no-store')
  })

  app.post('/requests', async (c) => {
    const agent = who(options.agents, bearer(c))
    if (!agent) return c.json({ error: 'unauthorized' }, 401)
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const text = (key: string): string => (typeof body[key] === 'string' ? (body[key] as string) : '')
    try {
      // The agent name comes from its token, never from the body.
      const approval = options.queue.request({
        agent,
        amountUsd: text('amountUsd'),
        recipient: text('recipient'),
        network: text('network'),
        reason: text('reason'),
        ...(text('resource') ? { resource: text('resource') } : {}),
      })
      return c.json(view(approval), 201)
    } catch (err) {
      if (err instanceof ApprovalError) return fail(c, err)
      return c.json({ error: 'invalid', message: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.get('/requests/:id', (c) => {
    const agent = who(options.agents, bearer(c))
    const approver = who(options.approvers, bearer(c)) ?? sessionOf(c)?.approver
    if (!agent && !approver) return c.json({ error: 'unauthorized' }, 401)
    const approval = options.queue.get(c.req.param('id'))
    // Same answer for a missing request and another agent's request.
    if (!approval || (!approver && approval.agent !== agent)) return c.json({ error: 'not_found' }, 404)
    return c.json(view(approval))
  })

  app.get('/requests', (c) => {
    if (!who(options.approvers, bearer(c)) && !sessionOf(c)) return c.json({ error: 'unauthorized' }, 401)
    return c.json(options.queue.list().map(view))
  })

  app.post('/requests/:id/:decision{approve|deny}', async (c) => {
    const decide = (approver: string, note: string | undefined): Approval =>
      c.req.param('decision') === 'approve'
        ? options.queue.approve(c.req.param('id'), approver, note)
        : options.queue.deny(c.req.param('id'), approver, note)
    try {
      const apiApprover = who(options.approvers, bearer(c))
      if (apiApprover) {
        const body = (await c.req.json().catch(() => ({}))) as { note?: unknown }
        return c.json(view(decide(apiApprover, typeof body.note === 'string' ? body.note : undefined)))
      }
      const session = sessionOf(c)
      if (!session) return c.json({ error: 'unauthorized' }, 401)
      const form = await c.req.parseBody()
      if (typeof form['csrf'] !== 'string' || !secretEquals(form['csrf'], session.csrf)) return c.json({ error: 'bad_form_token' }, 403)
      decide(session.approver, typeof form['note'] === 'string' ? form['note'] : undefined)
      return c.redirect('../../', 303)
    } catch (err) {
      return fail(c, err)
    }
  })

  app.post('/login', async (c) => {
    const form = await c.req.parseBody()
    const approver = who(options.approvers, typeof form['token'] === 'string' ? form['token'] : undefined)
    if (!approver) return c.html(loginPage(true), 401)
    for (const [id, s] of sessions) if (s.expiresAt <= now()) sessions.delete(id)
    const id = randomBytes(32).toString('hex')
    sessions.set(id, { approver, csrf: randomBytes(32).toString('hex'), expiresAt: now() + SESSION_MS })
    setCookie(c, COOKIE, id, { httpOnly: true, sameSite: 'Strict', secure: options.secureCookies ?? true, maxAge: SESSION_MS / 1000 })
    return c.redirect('./', 303)
  })

  app.get('/', (c) => {
    const session = sessionOf(c)
    if (!session) return c.html(loginPage(false))
    return c.html(listPage(options.queue.list('pending'), options.queue.list().filter((a) => a.status !== 'pending').slice(0, 20), session.csrf, session.approver))
  })

  return app
}

function view(a: Approval) {
  const { micros, ...rest } = a
  return { ...rest, amountUsd: formatMicros(BigInt(micros)) }
}

const page = (title: string, body: unknown) => html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>
:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:44rem;margin:2rem auto;padding:0 1rem}
article{border:1px solid #8886;border-radius:8px;padding:1rem;margin:1rem 0}h2{margin:.2rem 0;font-size:1.4rem}
dl{display:grid;grid-template-columns:auto 1fr;gap:.2rem 1rem}dd{margin:0;overflow-wrap:anywhere}dt{opacity:.7}
input,button{font:inherit;padding:.5rem .8rem}input{width:100%;box-sizing:border-box;margin:.5rem 0}button{margin-right:.5rem}</style></head><body><main>${body}</main></body></html>`

const loginPage = (failed: boolean) =>
  page('Sign in', html`<h1>Payment approvals</h1>${failed ? html`<p role="alert">That token is not valid.</p>` : ''}
<form method="post" action="login"><label>Approver token<input type="password" name="token" autocomplete="current-password" required></label><button>Sign in</button></form>`)

const listPage = (pending: Approval[], recent: Approval[], csrf: string, approver: string) =>
  page('Payment approvals', html`<h1>Payment approvals</h1><p>Signed in as ${approver}. An approval covers this exact amount and payee, once.</p>
${pending.length === 0 ? html`<p>Nothing is waiting for a decision.</p>` : ''}
${pending.map((a) => html`<article><h2>$${formatMicros(BigInt(a.micros))}</h2><dl><dt>Agent</dt><dd>${a.agent}</dd><dt>Pays to</dt><dd>${a.recipient}</dd><dt>Network</dt><dd>${a.network}</dd>
<dt>The agent's reason</dt><dd>${a.reason}</dd>${a.resource ? html`<dt>For</dt><dd>${a.resource}</dd>` : ''}<dt>Expires</dt><dd>${new Date(a.expiresAt).toISOString()}</dd></dl>
<form method="post" action="requests/${a.id}/approve"><input type="hidden" name="csrf" value="${csrf}"><label>Note (optional)<input name="note"></label><button>Approve</button><button formaction="requests/${a.id}/deny">Deny</button></form></article>`)}
${recent.length ? html`<h2>Recent decisions</h2><ul>${recent.map((a) => html`<li>$${formatMicros(BigInt(a.micros))} from ${a.agent}: ${a.status}${a.decidedBy ? ` by ${a.decidedBy}` : ''}</li>`)}</ul>` : ''}`)
