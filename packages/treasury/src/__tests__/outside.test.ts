import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Webhook } from 'standardwebhooks'
import { emitEvent } from '@agenti/sdk'
import { buildTravelRuleMessage, isPublicAddress, isValidLei, parseSdnXml, parseTravelRuleMessage, SanctionedAddressError, SanctionsScreener, SanctionsUnavailableError, WebhookDispatcher, withSlippage, type DeliveryResult } from '../index.js'

const SECRET = `whsec_${Buffer.from('a-test-secret-of-32-bytes-length').toString('base64')}`
const servers: Array<() => void> = []
afterEach(() => servers.splice(0).forEach((close) => close()))

async function receiver(statuses: number[]) {
  const seen: Array<{ type: string; data: Record<string, unknown>; id: string }> = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      const event = new Webhook(SECRET).verify(body, req.headers as Record<string, string>) as (typeof seen)[number]
      seen.push({ ...event, id: String(req.headers['webhook-id']) })
      const status = statuses.shift() ?? 200
      res.writeHead(status, status === 302 ? { location: 'http://127.0.0.1:1/' } : {})
      res.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  servers.push(() => server.close())
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`, seen }
}

describe('webhooks', () => {
  const sleep = async () => undefined
  it('signs, retries with the same id, and stops on success', async () => {
    const { url, seen } = await receiver([500, 429, 200])
    const hooks = new WebhookDispatcher({ endpoints: [{ url, secret: SECRET }], allowPrivateNetworks: true, sleep })
    const [result] = await hooks.send('earn', { amount: 5n })
    expect(result).toMatchObject({ delivered: true, attempts: 3, status: 200 })
    expect(new Set(seen.map((s) => s.id)).size).toBe(1)
    expect(seen[0]?.data).toEqual({ amount: '5' })
  })
  it('does not retry a refusal or follow a redirect, and reports giving up', async () => {
    const { url } = await receiver([400, 302])
    const ended: DeliveryResult[] = []
    const hooks = new WebhookDispatcher({ endpoints: [{ url, secret: SECRET }], allowPrivateNetworks: true, sleep, onResult: (r) => ended.push(r) })
    expect((await hooks.send('earn', {}))[0]).toMatchObject({ delivered: false, attempts: 1, status: 400 })
    expect((await hooks.send('earn', {}))[0]).toMatchObject({ delivered: false, attempts: 1, status: 302 })
    expect(ended).toHaveLength(2)
  })
  it('refuses private targets, before and after DNS', async () => {
    const at = (url: string) => () => new WebhookDispatcher({ endpoints: [{ url, secret: SECRET }] })
    for (const url of ['http://example.com', 'https://127.0.0.1', 'https://10.1.1.1', 'https://[::1]/', 'https://[::ffff:169.254.169.254]/', 'https://2130706433/', 'https://u:p@example.com']) {
      expect(at(url), url).toThrow()
    }
    const local = new WebhookDispatcher({ endpoints: [{ url: 'https://localhost:9', secret: SECRET }], maxAttempts: 1 })
    expect((await local.send('earn', {}))[0]?.error).toMatch(/private address/)
    for (const ip of ['100.64.0.1', '192.168.0.1', 'fe80::1', 'fd00::1', '64:ff9b::7f00:1', '2002:7f00:1::', '0.0.0.0']) expect(isPublicAddress(ip), ip).toBe(false)
    for (const ip of ['1.1.1.1', '2606:4700:4700::1111']) expect(isPublicAddress(ip), ip).toBe(true)
  })
  it('turns SDK events into webhooks, with one low-balance alert per drop', async () => {
    const { url, seen } = await receiver([])
    const done: DeliveryResult[] = []
    const hooks = new WebhookDispatcher({ endpoints: [{ url, secret: SECRET }], allowPrivateNetworks: true, onResult: (r) => done.push(r) })
    const stop = hooks.listen({ lowBalance: { 'USDC@base': '5' } })
    const balance = (amount: string) => emitEvent({ type: 'balance', address: '0x1', balances: [{ token: 'USDC', amount, chain: 'base' }], ts: 1 })
    emitEvent({ type: 'pay', url: 'https://x', amount: '1', network: 'eip155:8453', ts: 1 })
    balance('4.99'); balance('4'); balance('5'); balance('0.1')
    stop()
    balance('6'); balance('1')
    await expect.poll(() => done.length).toBe(3)
    expect(seen.map((s) => s.type).sort()).toEqual(['balance.low', 'balance.low', 'payment.sent'])
  })
})

const entry = (uid: number, ids: string) => `<sdnEntry><uid>${uid}</uid><firstName>A &amp; B</firstName><lastName>CO</lastName><programList><program>CYBER2</program></programList><idList>${ids}</idList></sdnEntry>`
const id = (currency: string, value: string) => `<id><uid>9</uid><idType>Digital Currency Address - ${currency}</idType><idNumber>${value}</idNumber></id>`
const EVM = '0xAbCdEf0000000000000000000000000000000009'
const SDN = `<sdnList><publshInformation><Publish_Date>12/15/2026</Publish_Date><Record_Count>2</Record_Count></publshInformation>${entry(1, '')}${entry(2, id('ETH', EVM) + id('SOL', 'SoLaDDr'))}</sdnList>`

describe('sanctions', () => {
  const serve = (text: string, status = 200) => (async () => new Response(text, { status })) as typeof fetch
  it('matches EVM addresses in any case and Solana exactly', async () => {
    const s = new SanctionsScreener({ fetch: serve(SDN) })
    await expect(s.assertClear(EVM.toLowerCase())).rejects.toThrow(SanctionedAddressError)
    expect(s.screen('SoLaDDr')).toMatchObject({ entity: 'A & B CO', programs: ['CYBER2'], currency: 'SOL' })
    await expect(s.assertClear('soladdr')).resolves.toBeUndefined()
  })
  it('fails closed: no list, old list, failed or cut-short download', async () => {
    let now = 1000
    const s = new SanctionsScreener({ fetch: serve(SDN), maxAgeMs: 10, now: () => now })
    expect(() => s.screen(EVM)).toThrow(SanctionsUnavailableError)
    await s.refresh()
    now += 11
    expect(() => s.screen('0x1')).toThrow(/too old/)
    await expect(new SanctionsScreener({ fetch: serve('', 503) }).assertClear('0x1')).rejects.toThrow(SanctionsUnavailableError)
    expect(() => parseSdnXml(SDN.replace('>2<', '>3<'))).toThrow(/announces 3/)
    expect(() => parseSdnXml(SDN.slice(0, -60))).toThrow(/incomplete/)
    expect(() => parseSdnXml('<html></html>')).toThrow(/not an SDN list/)
  })
  it('ignores a damaged cache file', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'ofac-')), 'list.json')
    writeFileSync(file, '{"version":1,"addresses":[]}')
    expect(new SanctionsScreener({ file }).status().loaded).toBe(false)
  })
})

describe('travel rule', () => {
  const person = (over = {}) => ({
    naturalPerson: { name: { nameIdentifier: [{ primaryIdentifier: 'Rossi', secondaryIdentifier: 'Ada', naturalPersonNameIdentifierType: 'LEGL' as const }] }, customerIdentification: 'c-1', ...over },
  })
  const vasp = (nationalIdentification: object) => ({ legalPerson: { name: { nameIdentifier: [{ legalPersonName: 'Example VASP', legalPersonNameIdentifierType: 'LEGL' as const }] }, nationalIdentification } })
  const lei = { nationalIdentifier: '5493001KJTIIGC8Y1R12', nationalIdentifierType: 'LEIX' as const }
  const message = (over: Record<string, unknown> = {}) => ({
    originator: { originatorPerson: [person()], accountNumber: ['0x1'] },
    beneficiary: { beneficiaryPerson: [person({ customerIdentification: undefined })], accountNumber: ['0x2'] },
    originatingVASP: vasp(lei),
    ...over,
  }) as unknown as Parameters<typeof buildTravelRuleMessage>[0]

  it('builds a message that survives JSON', () => {
    const built = buildTravelRuleMessage(message())
    expect(built.payloadMetadata.payloadVersion).toBe('101.2023')
    expect(parseTravelRuleMessage(JSON.parse(JSON.stringify(built)))).toEqual(JSON.parse(JSON.stringify(built)))
  })
  it('enforces the constraints of the standard', () => {
    const originator = (p: object) => message({ originator: { originatorPerson: [p], accountNumber: ['0x1'] } })
    const address = { addressType: 'HOME', townName: 'Rome', country: 'IT' }
    const cases: Array<[RegExp, ReturnType<typeof message>]> = [
      [/C1/, originator(person({ customerIdentification: undefined }))],
      [/C2/, originator(person({ dateAndPlaceOfBirth: { dateOfBirth: '2999-01-01', placeOfBirth: 'Rome' } }))],
      [/C3/, originator(person({ countryOfResidence: 'ZZ' }))],
      [/C6/, originator(person({ name: { nameIdentifier: [{ primaryIdentifier: 'x', naturalPersonNameIdentifierType: 'ALIA' }] } }))],
      [/C7/, message({ originatingVASP: vasp({ nationalIdentifier: '1', nationalIdentifierType: 'CCPT', registrationAuthority: 'RA000001' }) })],
      [/C8/, originator(person({ geographicAddress: [address] }))],
      [/C9/, message({ originatingVASP: vasp({ nationalIdentifier: '1', nationalIdentifierType: 'RAID' }) })],
      [/C11/, message({ originatingVASP: vasp({ ...lei, nationalIdentifier: '5493001KJTIIGC8Y1R13' }) })],
      [/C12/, message({ transferPath: { transferPath: [{ intermediaryVASP: vasp(lei), sequence: 1 }] } })],
    ]
    for (const [code, bad] of cases) expect(() => buildTravelRuleMessage(bad), String(code)).toThrow(code)
  })
  it('checks LEI digits', () => {
    expect(isValidLei('5493001KJTIIGC8Y1R12')).toBe(true)
    expect(isValidLei('5493001KJTIIGC8Y1R21')).toBe(false)
  })
})

it('keeps slippage inside its limits', () => {
  expect(withSlippage(10_000n)).toBe(9_950n)
  expect(() => withSlippage(1n, 501)).toThrow()
})
