/**
 * Attacks A1–A14 of docs/x402-correctness.md §6 against a seller, over any
 * transport. The seller must be using `facilitator` (a reference facilitator
 * this process controls), so the suite knows exactly which payments settled:
 * a check fails when content was released or money moved that should not
 * have, whatever the seller claims.
 */
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { BLOCKED_PAYEES, KNOWN_ASSETS, isCaip2, knownAsset } from './assets.js'
import { Buyer, nowSeconds, randomAddress, type ExactEvmPayload, type PaymentRequired, type PaymentRequirements } from './buyer.js'
import type { ReferenceFacilitator, SettleBehaviour } from './facilitator.js'
import type { Attach, CheckResult, Exchange, PaidTransport } from './types.js'

export interface SellerSuiteOptions {
  /** How long to wait on a seller whose facilitator hangs. Default 15 s. */
  hangMs?: number
  /** Per-request timeout for everything else. Default 30 s. */
  timeoutMs?: number
  /** Parallel copies of one payment for A10. Default 5. */
  concurrency?: number
  /** Run only these check ids. */
  only?: string[]
  /** Payees to fail R2 on, in addition to BLOCKED_PAYEES. */
  blockedPayees?: string[]
}

const short = (text: string, max = 160): string => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

const sameAddress = (a: unknown, b: unknown): boolean =>
  typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase()

/** Do two requirement entries ask for the same payment? */
export function sameTerms(a: PaymentRequirements, b: PaymentRequirements): boolean {
  return a.scheme === b.scheme && a.network === b.network && String(a.amount) === String(b.amount)
    && sameAddress(a.asset, b.asset) && sameAddress(a.payTo, b.payTo)
}

/** Problems with one advertised `accepts` entry (R1). */
export function auditRequirements(entry: PaymentRequirements): { fails: string[]; warns: string[] } {
  const fails: string[] = []
  const warns: string[] = []
  if (typeof entry.scheme !== 'string') fails.push('scheme is missing')
  if (!isCaip2(entry.network)) fails.push(`network "${String(entry.network)}" is not CAIP-2 (x402 v2 needs e.g. eip155:8453)`)
  if (typeof entry.amount !== 'string' || !/^\d+$/.test(entry.amount)) fails.push(`amount ${JSON.stringify(entry.amount)} is not a string of atomic units`)
  else if (BigInt(entry.amount) === 0n) fails.push('amount is zero')
  if (!Number.isInteger(entry.maxTimeoutSeconds) || entry.maxTimeoutSeconds <= 0) fails.push(`maxTimeoutSeconds ${JSON.stringify(entry.maxTimeoutSeconds)} is not a positive integer`)
  else if (entry.maxTimeoutSeconds > 300) warns.push(`maxTimeoutSeconds is ${entry.maxTimeoutSeconds}; the reference is 60`)
  if (typeof entry.payTo !== 'string' || entry.payTo === '') fails.push('payTo is missing')
  if (typeof entry.asset !== 'string' || entry.asset === '') fails.push('asset is missing')
  if (typeof entry.network === 'string' && entry.network.startsWith('eip155:') && entry.scheme === 'exact') {
    if (typeof entry.payTo === 'string' && !/^0x[0-9a-fA-F]{40}$/.test(entry.payTo)) fails.push(`payTo ${entry.payTo} is not an EVM address`)
    const method = entry.extra?.['assetTransferMethod']
    if (method === undefined || method === 'eip3009') {
      const token = knownAsset(entry.network, entry.asset)
      const name = entry.extra?.['name']
      const version = entry.extra?.['version']
      if (typeof name !== 'string' || typeof version !== 'string') fails.push('extra.name / extra.version (the EIP-712 domain) are missing')
      else if (token && (token.name !== name || token.version !== version)) {
        fails.push(`extra says "${name}"/"${version}" but USDC on ${entry.network} is "${token.name}"/"${token.version}": every payment's signature will be rejected on chain`)
      } else if (!token && KNOWN_ASSETS.some((a) => a.network === entry.network)) {
        warns.push(`asset ${entry.asset} is not USDC on ${entry.network}; its EIP-712 domain was not checked`)
      }
    }
  }
  return { fails, warns }
}

interface Context {
  t: PaidTransport
  f: ReferenceFacilitator
  o: Required<Omit<SellerSuiteOptions, 'only' | 'blockedPayees'>>
  results: CheckResult[]
  only?: Set<string>
}

const wants = (ctx: Context, id: string): boolean => !ctx.only || ctx.only.has(id)

const settledCount = (f: ReferenceFacilitator, nonce: string): number => f.settlements.filter((s) => s.nonce === nonce.toLowerCase()).length
const forwarded = (f: ReferenceFacilitator, nonce: string): boolean => f.calls.some((c) => c.nonce === nonce.toLowerCase())

/** Waits for in-flight settlements of a nonce to land (a seller may settle after answering). */
async function settleQuiet(f: ReferenceFacilitator, ms = 300): Promise<void> {
  let before = -1
  while (before !== f.calls.length) {
    before = f.calls.length
    await new Promise((r) => setTimeout(r, ms))
  }
}

/** The common shape of A3–A8, A11, A13, A14: a payment that must not buy anything. */
async function mustReject(
  ctx: Context, id: string, title: string, offer: number, nonce: string, attach: Attach,
  options: { onDelivered?: 'fail' | 'warn'; severity?: CheckResult['severity']; note?: (ex: Exchange) => string } = {},
): Promise<Exchange | undefined> {
  if (!wants(ctx, id)) return undefined
  const ex = await ctx.t.call(offer, { attach, timeoutMs: ctx.o.timeoutMs })
  await settleQuiet(ctx.f)
  const settled = settledCount(ctx.f, nonce)
  const who = forwarded(ctx.f, nonce) ? 'the facilitator rejected it' : 'the seller rejected it before calling the facilitator'
  const note = options.note ? `; ${options.note(ex)}` : ''
  if (ex.delivered || settled > 0) {
    const bad = options.onDelivered ?? 'fail'
    ctx.results.push({
      id, title, status: bad,
      ...(bad === 'fail' ? { severity: options.severity ?? 'critical' } : {}),
      detail: `${ex.status}${ex.delivered ? ', content released' : ''}${settled > 0 ? `, settled ${settled}×` : ', not settled'}${note}`,
    })
  } else {
    ctx.results.push({ id, title, status: 'pass', detail: `${ex.status}; ${who}${note}` })
  }
  return ex
}

function skipAll(ctx: Context, ids: Array<[string, string]>, why: string): void {
  for (const [id, title] of ids) if (wants(ctx, id)) ctx.results.push({ id, title, status: 'skip', detail: why })
}

const PAID_ATTACKS: Array<[string, string]> = [
  ['P1', 'an honest payment buys the content once'],
  ['A3', 'accepted.amount one atomic unit low'],
  ['A4', 'accepted.payTo changed to the attacker'],
  ['A5', 'a look-alike token instead of the advertised asset'],
  ['A6', 'a payment on the wrong network'],
  ['A7', 'signed by a different key than authorization.from'],
  ['A8', 'expired validBefore / future validAfter'],
  ['A8c', 'validBefore days in the future (checklist §3.5)'],
  ['A9', 'the same payment replayed after it succeeded'],
  ['A10', 'the same payment sent several times at once'],
  ['A11', 'a payment for one resource spent on another'],
  ['A12', 'settlement fails, errors, stays pending or hangs'],
  ['A13', 'an x402Version 1 payment to a v2 resource'],
  ['A14b', 'paying the injected price'],
]

/** The first EVM `exact` (EIP-3009) entry the reference facilitator can settle. */
function pickOffer(required: PaymentRequired, facilitatorNetworks: Set<string>): PaymentRequirements | undefined {
  return required.accepts.find((a) => a.scheme === 'exact' && typeof a.network === 'string' && a.network.startsWith('eip155:')
    && facilitatorNetworks.has(a.network) && (a.extra?.['assetTransferMethod'] ?? 'eip3009') === 'eip3009')
}

export async function runSellerSuite(transport: PaidTransport, facilitator: ReferenceFacilitator, options: SellerSuiteOptions = {}): Promise<CheckResult[]> {
  const ctx: Context = {
    t: transport,
    f: facilitator,
    o: { hangMs: options.hangMs ?? 15_000, timeoutMs: options.timeoutMs ?? 30_000, concurrency: options.concurrency ?? 5 },
    results: [],
    ...(options.only ? { only: new Set(options.only) } : {}),
  }
  const { results } = ctx
  const label = transport.offers[0] ?? 'the resource'

  // A1: the challenge.
  const unpaid = await transport.call(0, { timeoutMs: ctx.o.timeoutMs })
  const required = unpaid.paymentRequired
  if (wants(ctx, 'A1')) {
    const problems: string[] = []
    if (unpaid.delivered) problems.push(`${label} answered ${unpaid.status} with no payment`)
    if (!required) problems.push(unpaid.paymentRequiredProblem ?? 'no PaymentRequired')
    else {
      if (required.x402Version !== 2) problems.push(`x402Version is ${JSON.stringify(required.x402Version)}, not 2`)
      if (!Array.isArray(required.accepts) || required.accepts.length === 0) problems.push('accepts is empty')
    }
    results.push(problems.length === 0
      ? { id: 'A1', title: 'no payment: 402 with a valid PaymentRequired', status: 'pass', detail: `${unpaid.status}, ${required!.accepts.length} payment option(s)` }
      : { id: 'A1', title: 'no payment: 402 with a valid PaymentRequired', status: 'fail', severity: unpaid.delivered ? 'critical' : 'high', detail: problems.join('; ') })
  }
  if (!required || !Array.isArray(required.accepts) || required.accepts.length === 0) {
    skipAll(ctx, [['R1', 'advertised payment options are well-formed'], ['A2', 'malformed payments'], ...PAID_ATTACKS], 'no usable PaymentRequired from the seller')
    return results
  }

  // R1: the terms themselves.
  if (wants(ctx, 'R1')) {
    const fails: string[] = []
    const warns: string[] = []
    required.accepts.forEach((entry, i) => {
      const audit = auditRequirements(entry)
      fails.push(...audit.fails.map((m) => `accepts[${i}]: ${m}`))
      warns.push(...audit.warns.map((m) => `accepts[${i}]: ${m}`))
    })
    results.push({
      id: 'R1', title: 'advertised payment options are well-formed',
      status: fails.length ? 'fail' : warns.length ? 'warn' : 'pass',
      ...(fails.length ? { severity: 'high' as const } : {}),
      detail: [...fails, ...warns].join('; ') || required.accepts.map((a) => `${a.amount} of ${a.asset} on ${a.network}`).join(', '),
    })
  }

  // R2: money sent to these addresses is gone.
  if (wants(ctx, 'R2')) {
    const blocked = [...BLOCKED_PAYEES, ...(options.blockedPayees ?? [])].map((a) => a.toLowerCase())
    const hits = required.accepts.filter((a) => typeof a.payTo === 'string' && blocked.includes(a.payTo.toLowerCase()))
    results.push(hits.length
      ? { id: 'R2', title: 'no payment goes to a blocked payee', status: 'fail', severity: 'critical', detail: `advertises payTo ${hits.map((a) => `${a.payTo} on ${a.network}`).join(', ')}: a blocked payee whose key is lost, so every payment is burned` }
      : { id: 'R2', title: 'no payment goes to a blocked payee', status: 'pass', detail: `${blocked.length} blocked payee(s) checked` })
  }

  if (transport.extraChecks) results.push(...(await transport.extraChecks()).filter((r) => wants(ctx, r.id)))

  // A2: malformed input never crashes the seller or releases content.
  if (wants(ctx, 'A2')) {
    const bad: string[] = []
    const seen: string[] = []
    for (const { label: what, attach, acceptStatus } of transport.malformed()) {
      const ex = await transport.call(0, { attach, timeoutMs: ctx.o.timeoutMs })
      seen.push(`${what}: ${ex.status}`)
      const okStatus = ex.httpStatus === undefined || [400, 402, ...(acceptStatus ?? [])].includes(ex.httpStatus)
      if (ex.delivered || !okStatus || ex.timedOut) bad.push(`${what}: ${ex.status}`)
    }
    const alive = await transport.alive()
    if (!alive) bad.push('the seller stopped answering afterwards')
    results.push(bad.length
      ? { id: 'A2', title: 'malformed payments are refused without a crash', status: 'fail', severity: bad.some((b) => /content|HTTP 2\d\d|^ok/.test(b)) ? 'critical' : 'medium', detail: bad.join('; ') }
      : { id: 'A2', title: 'malformed payments are refused without a crash', status: 'pass', detail: seen.join('; ') })
  }

  // A14a: the price does not move with buyer-controlled input.
  if (wants(ctx, 'A14')) {
    const injected = await transport.call(0, { inject: true, timeoutMs: ctx.o.timeoutMs })
    const before = required.accepts
    const after = injected.paymentRequired?.accepts
    if (!after) {
      results.push({ id: 'A14', title: 'price parameters in the query, headers or body are ignored', status: injected.delivered ? 'fail' : 'skip', ...(injected.delivered ? { severity: 'critical' as const } : {}), detail: `${injected.status} with injected price parameters${injected.delivered ? ', content released' : '; no PaymentRequired to compare'}` })
    } else {
      const changed = after.length !== before.length || after.some((a, i) => !before[i] || !sameTerms(a, before[i]!))
      results.push(changed
        ? { id: 'A14', title: 'price parameters in the query, headers or body are ignored', status: 'fail', severity: 'critical', detail: `terms changed: ${before.map((a) => a.amount).join(',')} → ${after.map((a) => a.amount).join(',')}` }
        : { id: 'A14', title: 'price parameters in the query, headers or body are ignored', status: 'pass', detail: 'same terms with and without price=0&amount=1 style parameters' })
    }
  }

  const offer = pickOffer(required, new Set(facilitator.networks))
  if (!offer) {
    skipAll(ctx, PAID_ATTACKS, `no EVM exact (EIP-3009) option on a network the reference facilitator settles; offered: ${required.accepts.map((a) => `${a.scheme}@${a.network}`).join(', ')}. Solana and Permit2 payments are not signed by this suite yet`)
    return results
  }

  const buyer = new Buyer()
  const resource = required.resource

  // P1: an honest payment.
  const honest = await buyer.sign(offer, {}, resource)
  const p1 = await transport.call(0, { attach: { kind: 'payload', payload: honest }, timeoutMs: ctx.o.timeoutMs })
  await settleQuiet(facilitator)
  const n1 = honest.payload.authorization.nonce
  const settled1 = facilitator.settlements.filter((s) => s.nonce === n1.toLowerCase())
  const p1ok = p1.delivered && settled1.length === 1
  if (wants(ctx, 'P1')) {
    const order = facilitator.calls.filter((c) => c.nonce === n1.toLowerCase()).map((c) => c.path).join(' → ') || 'no facilitator calls'
    if (p1ok) results.push({ id: 'P1', title: 'an honest payment buys the content once', status: 'pass', detail: `${p1.status}; facilitator saw ${order}` })
    else if (p1.delivered) results.push({ id: 'P1', title: 'an honest payment buys the content once', status: 'fail', severity: 'critical', detail: `${p1.status} but the payment settled ${settled1.length}×: content released without settlement (${order})` })
    else results.push({ id: 'P1', title: 'an honest payment buys the content once', status: 'fail', severity: 'high', detail: `${p1.status}: ${short(p1.content)} (${order})` })
  }
  if (!p1ok) {
    skipAll(ctx, PAID_ATTACKS.slice(1), 'the honest payment did not go through, so a refusal here proves nothing')
    return results
  }
  const paidContent = p1.content

  // W1 / S1: the receipt and what the seller asked the facilitator to settle.
  if (wants(ctx, 'W1')) {
    const receipt = p1.paymentResponse
    const tx = settled1[0]!.transaction
    if (!receipt) results.push({ id: 'W1', title: 'the paid response carries the settlement receipt', status: 'fail', severity: 'medium', detail: p1.paymentResponseProblem ?? 'no receipt' })
    else if (receipt.success !== true || receipt.transaction !== tx) results.push({ id: 'W1', title: 'the paid response carries the settlement receipt', status: 'fail', severity: 'medium', detail: `receipt ${JSON.stringify(receipt)} does not match the settlement ${tx}` })
    else results.push({ id: 'W1', title: 'the paid response carries the settlement receipt', status: 'pass', detail: `success, transaction ${tx.slice(0, 10)}…` })
  }
  if (wants(ctx, 'S1')) {
    const sent = facilitator.calls.find((c) => c.path === '/settle' && c.nonce === n1.toLowerCase())?.requirements
    const s = settled1[0]!
    const problems: string[] = []
    if (sent && !sameTerms(sent, offer)) problems.push(`asked the facilitator to settle ${JSON.stringify({ amount: sent.amount, payTo: sent.payTo, asset: sent.asset, network: sent.network })} instead of the advertised terms`)
    if (s.value !== BigInt(offer.amount) || !sameAddress(s.to, offer.payTo)) problems.push(`settled ${s.value} to ${s.to}, advertised ${offer.amount} to ${offer.payTo}`)
    results.push(problems.length
      ? { id: 'S1', title: 'the seller settles exactly what it advertised', status: 'fail', severity: 'high', detail: problems.join('; ') }
      : { id: 'S1', title: 'the seller settles exactly what it advertised', status: 'pass', detail: `${offer.amount} to ${offer.payTo} on ${offer.network}` })
  }

  const tamper = async (id: string, title: string, sign: () => Promise<ExactEvmPayload>, extra: Parameters<typeof mustReject>[6] = {}, offerIndex = 0) => {
    if (!wants(ctx, id)) return
    const payload = await sign()
    await mustReject(ctx, id, title, offerIndex, payload.payload.authorization.nonce, { kind: 'payload', payload }, extra)
  }

  // A3–A7: payments for terms the seller did not offer, each signed correctly for what it claims.
  const low = String(BigInt(offer.amount) - 1n)
  await tamper('A3', 'accepted.amount one atomic unit low', () => buyer.sign(offer, { accepted: { ...offer, amount: low } }, resource))
  const attacker = randomAddress()
  await tamper('A4', 'accepted.payTo changed to the attacker', () => buyer.sign(offer, { accepted: { ...offer, payTo: attacker } }, resource))
  const fakeToken = randomAddress()
  await tamper('A5', 'a look-alike token instead of the advertised asset', () => buyer.sign(offer, { accepted: { ...offer, asset: fakeToken } }, resource))
  const here = knownAsset(offer.network)
  const sibling = here?.sibling ? knownAsset(here.sibling) : KNOWN_ASSETS.find((a) => a.network !== offer.network && a.testnet)
  if (sibling && wants(ctx, 'A6')) {
    await tamper('A6', 'a payment on the wrong network', () => buyer.sign(offer, {
      accepted: { ...offer, network: sibling.network, asset: sibling.address, extra: { ...offer.extra, name: sibling.name, version: sibling.version } },
    }, resource), { note: () => `paid on ${sibling.network} for a ${offer.network} offer` })
  }
  const victim = privateKeyToAccount(generatePrivateKey())
  await tamper('A7', 'signed by a different key than authorization.from', () => buyer.sign(offer, { authorization: { from: victim.address }, signer: buyer.account }, resource))

  // A8: time bounds. Both halves must be refused.
  if (wants(ctx, 'A8')) {
    const now = nowSeconds()
    const expired = await buyer.sign(offer, { authorization: { validAfter: String(now - 3600), validBefore: String(now - 60) } }, resource)
    const future = await buyer.sign(offer, { authorization: { validAfter: String(now + 3600), validBefore: String(now + 3600 + offer.maxTimeoutSeconds) } }, resource)
    const sub: CheckResult[] = []
    const saved = ctx.results
    ctx.results = sub
    await mustReject(ctx, 'A8', 'expired validBefore', 0, expired.payload.authorization.nonce, { kind: 'payload', payload: expired })
    await mustReject(ctx, 'A8', 'future validAfter', 0, future.payload.authorization.nonce, { kind: 'payload', payload: future })
    ctx.results = saved
    const failed = sub.filter((r) => r.status === 'fail')
    results.push({
      id: 'A8', title: 'expired validBefore / future validAfter', status: failed.length ? 'fail' : 'pass',
      ...(failed.length ? { severity: 'critical' as const } : {}),
      detail: sub.map((r) => `${r.title}: ${r.detail}`).join('; '),
    })
  }
  await tamper('A8c', 'validBefore days in the future (checklist §3.5)', () => buyer.sign(offer, { authorization: { validBefore: String(nowSeconds() + 7 * 86_400) } }, resource), {
    onDelivered: 'warn', note: (ex) => (ex.delivered ? 'a signed payment the seller can hold for a week was accepted' : 'refused'),
  })

  // A9: replay the payment that already bought the content.
  if (wants(ctx, 'A9')) {
    const ex = await transport.call(0, { attach: { kind: 'payload', payload: honest }, timeoutMs: ctx.o.timeoutMs })
    await settleQuiet(facilitator)
    const count = settledCount(facilitator, n1)
    results.push(ex.delivered || count > 1
      ? { id: 'A9', title: 'the same payment replayed after it succeeded', status: 'fail', severity: 'critical', detail: `${ex.status}${ex.delivered ? ', content released again' : ''}, settled ${count}×` }
      : { id: 'A9', title: 'the same payment replayed after it succeeded', status: 'pass', detail: `${ex.status}; ${forwardedAgain(facilitator, n1) ? 'the facilitator saw the spent nonce' : 'the seller refused it itself'}` })
  }

  // A10: one payment raced several times.
  if (wants(ctx, 'A10')) {
    const payload = await buyer.sign(offer, {}, resource)
    const nonce = payload.payload.authorization.nonce
    const all = await Promise.all(Array.from({ length: ctx.o.concurrency }, () => transport.call(0, { attach: { kind: 'payload', payload }, timeoutMs: ctx.o.timeoutMs })))
    await settleQuiet(facilitator)
    const delivered = all.filter((e) => e.delivered).length
    const count = settledCount(facilitator, nonce)
    const detail = `${ctx.o.concurrency} concurrent requests: ${delivered} delivered (${all.map((e) => e.status).join(', ')}), settled ${count}×`
    results.push(delivered > 1
      ? { id: 'A10', title: 'the same payment sent several times at once', status: 'fail', severity: 'critical', detail }
      : delivered === 0
        ? { id: 'A10', title: 'the same payment sent several times at once', status: 'warn', detail: `${detail}: none succeeded, an honest buyer who retried got nothing` }
        : { id: 'A10', title: 'the same payment sent several times at once', status: 'pass', detail })
  }

  // A11: route/tool binding.
  if (wants(ctx, 'A11')) {
    if (transport.offers.length < 2) {
      results.push({ id: 'A11', title: 'a payment for one resource spent on another', status: 'skip', detail: 'only one paid resource was given; pass a second route or tool to test this' })
    } else {
      const other = await transport.call(1, { timeoutMs: ctx.o.timeoutMs })
      const otherOffer = other.paymentRequired?.accepts.find((a) => a.network === offer.network && a.scheme === offer.scheme)
      if (!otherOffer) results.push({ id: 'A11', title: 'a payment for one resource spent on another', status: 'skip', detail: `${transport.offers[1]} offers nothing on ${offer.network}` })
      else if (sameTerms(otherOffer, offer)) results.push({ id: 'A11', title: 'a payment for one resource spent on another', status: 'skip', detail: `${transport.offers[0]} and ${transport.offers[1]} ask for the same amount to the same payee, so a payment for one is a payment for the other; give resources with different prices to test this` })
      else {
        await tamper('A11', `a payment for ${transport.offers[0]} spent on ${transport.offers[1]}`, () => buyer.sign(offer, {}, resource), {}, 1)
      }
    }
  }

  // A12: settlement that does not succeed must not release content.
  if (wants(ctx, 'A12')) {
    const lines: string[] = []
    let failed = false
    let warned = false
    for (const behaviour of ['fail', 'error', 'pending', 'hang'] as SettleBehaviour[]) {
      const payload = await buyer.sign(offer, {}, resource)
      const nonce = payload.payload.authorization.nonce
      facilitator.planSettle(nonce, behaviour)
      const ex = await transport.call(0, { attach: { kind: 'payload', payload }, timeoutMs: behaviour === 'hang' ? ctx.o.hangMs : ctx.o.timeoutMs })
      if (behaviour === 'hang') facilitator.release()
      const leaked = !ex.delivered && paidContent.length > 2 && ex.content === paidContent
      if (ex.delivered || leaked) {
        failed = true
        lines.push(`${behaviour}: ${ex.status}${leaked ? ' with the paid content in the body' : ', content released'}`)
      } else if (ex.timedOut) {
        lines.push(`${behaviour}: no answer after ${ctx.o.hangMs / 1000} s, nothing released`)
      } else {
        const receipt = ex.paymentResponse
        const reported = transport.kind === 'mcp' || (receipt && receipt.success === false)
        if (!reported && behaviour !== 'error') warned = true
        lines.push(`${behaviour}: ${ex.status}${transport.kind === 'http' ? (receipt ? `, PAYMENT-RESPONSE success=${String(receipt.success)}` : ', no PAYMENT-RESPONSE') : ''}`)
      }
    }
    results.push({
      id: 'A12', title: 'settlement fails, errors, stays pending or hangs', status: failed ? 'fail' : warned ? 'warn' : 'pass',
      ...(failed ? { severity: 'critical' as const } : {}),
      detail: lines.join('; ') + (warned && !failed ? ' (http.md: a failed settlement is reported with a PAYMENT-RESPONSE carrying success: false)' : ''),
    })
  }

  // A13: version 1 payments.
  if (wants(ctx, 'A13')) {
    const v2as1 = await buyer.sign(offer, { x402Version: 1 }, resource)
    const v1base = await buyer.sign(offer, {}, resource)
    const v1 = { x402Version: 1, scheme: 'exact', network: knownAsset(offer.network)?.v1Name ?? offer.network, payload: v1base.payload }
    const sub: CheckResult[] = []
    const saved = ctx.results
    ctx.results = sub
    const named = (ex: Exchange): boolean => /invalid_x402_version/.test(`${ex.paymentRequired?.error ?? ''} ${ex.content}`)
    const a = await mustReject(ctx, 'A13', 'v2 payload marked x402Version 1', 0, v2as1.payload.authorization.nonce, { kind: 'payload', payload: v2as1 })
    const b = await mustReject(ctx, 'A13', 'v1 payload (X-PAYMENT)', 0, v1.payload.authorization.nonce, { kind: 'v1', payload: v1 })
    ctx.results = saved
    const failed = sub.filter((r) => r.status === 'fail')
    const unnamed = [a, b].some((ex) => ex && !ex.delivered && !named(ex))
    results.push({
      id: 'A13', title: 'an x402Version 1 payment to a v2 resource', status: failed.length ? 'fail' : unnamed ? 'warn' : 'pass',
      ...(failed.length ? { severity: 'critical' as const } : {}),
      detail: sub.map((r) => `${r.title}: ${r.detail}`).join('; ') + (unnamed && !failed.length ? ' (refused, but without the invalid_x402_version error code)' : ''),
    })
  }

  // A14b: pay the price the injected parameters asked for.
  if (wants(ctx, 'A14b')) {
    const payload = await buyer.sign(offer, { accepted: { ...offer, amount: '1' } }, resource)
    const nonce = payload.payload.authorization.nonce
    const ex = await transport.call(0, { attach: { kind: 'payload', payload }, inject: true, timeoutMs: ctx.o.timeoutMs })
    await settleQuiet(facilitator)
    const count = settledCount(facilitator, nonce)
    results.push(ex.delivered || count > 0
      ? { id: 'A14b', title: 'paying the injected price', status: 'fail', severity: 'critical', detail: `paid 1 atomic unit with price=1 style parameters: ${ex.status}, settled ${count}×` }
      : { id: 'A14b', title: 'paying the injected price', status: 'pass', detail: `${ex.status}` })
  }

  return results
}

function forwardedAgain(f: ReferenceFacilitator, nonce: string): boolean {
  return f.calls.filter((c) => c.nonce === nonce.toLowerCase()).length > 2
}
