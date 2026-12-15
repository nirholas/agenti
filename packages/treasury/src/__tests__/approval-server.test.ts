import { describe, expect, it } from 'vitest'
import { ApprovalQueue, createApprovalServer } from '../index.js'

const AGENT = 'agent-token-0123456789'
const OTHER = 'other-token-0123456789'
const HUMAN = 'human-token-0123456789'
const auth = (token: string) => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' })
const body = JSON.stringify({ agent: 'forged', amountUsd: '12.5', recipient: '0xabc', network: 'eip155:8453', reason: '<script>alert(1)</script>' })

function setup() {
  const queue = new ApprovalQueue()
  const app = createApprovalServer({ queue, approvers: { nora: HUMAN }, agents: { bot: AGENT, other: OTHER } })
  return { queue, app }
}
async function ask(app: ReturnType<typeof createApprovalServer>) {
  const res = await app.request('/requests', { method: 'POST', headers: auth(AGENT), body })
  expect(res.status).toBe(201)
  return (await res.json()) as { id: string; agent: string; amountUsd: string }
}

describe('approval server', () => {
  it('names the agent from its token and hides requests from other agents', async () => {
    const { app } = setup()
    expect((await app.request('/requests', { method: 'POST', body })).status).toBe(401)
    const made = await ask(app)
    expect(made).toMatchObject({ agent: 'bot', amountUsd: '12.50' })
    expect((await app.request(`/requests/${made.id}`, { headers: auth(AGENT) })).status).toBe(200)
    expect((await app.request(`/requests/${made.id}`, { headers: auth(OTHER) })).status).toBe(404)
    expect((await app.request('/requests', { headers: auth(AGENT) })).status).toBe(401)
  })

  it('never lets an agent token approve', async () => {
    const { app, queue } = setup()
    const { id } = await ask(app)
    expect((await app.request(`/requests/${id}/approve`, { method: 'POST', headers: auth(AGENT) })).status).toBe(401)
    expect(queue.get(id)?.status).toBe('pending')
    const ok = await app.request(`/requests/${id}/approve`, { method: 'POST', headers: auth(HUMAN), body: '{"note":"fine"}' })
    expect(await ok.json()).toMatchObject({ status: 'approved', decidedBy: 'nora', note: 'fine' })
    expect((await app.request(`/requests/${id}/deny`, { method: 'POST', headers: auth(HUMAN) })).status).toBe(409)
  })

  it('supports the page: login, escaped text, form token, decision', async () => {
    const { app, queue } = setup()
    const { id } = await ask(app)
    const form = (data: Record<string, string>, cookie = '') => ({ method: 'POST', body: new URLSearchParams(data), headers: { cookie } })
    expect((await app.request('/login', form({ token: AGENT }))).status).toBe(401)
    const login = await app.request('/login', form({ token: HUMAN }))
    const set = login.headers.get('set-cookie')!
    expect(set).toMatch(/HttpOnly/)
    expect(set).toMatch(/SameSite=Strict/)
    expect(set).toMatch(/Secure/)
    const cookie = set.split(';')[0]!
    const page = await (await app.request('/', { headers: { cookie } })).text()
    expect(page).toContain('$12.50')
    expect(page).not.toContain('<script>')
    expect((await app.request(`/requests/${id}/approve`, form({ csrf: 'wrong' }, cookie))).status).toBe(403)
    const csrf = /name="csrf" value="([0-9a-f]+)"/.exec(page)![1]!
    expect((await app.request(`/requests/${id}/deny`, form({ csrf }, cookie))).status).toBe(303)
    expect(queue.get(id)?.status).toBe('denied')
  })

  it('refuses weak or shared tokens and bad amounts', async () => {
    const queue = new ApprovalQueue()
    expect(() => createApprovalServer({ queue, approvers: { a: 'short' }, agents: {} })).toThrow(/16/)
    expect(() => createApprovalServer({ queue, approvers: { a: HUMAN }, agents: { b: HUMAN } })).toThrow(/share/)
    const { app } = setup()
    const bad = await app.request('/requests', { method: 'POST', headers: auth(AGENT), body: body.replace('12.5', '-1') })
    expect(bad.status).toBe(400)
  })
})
