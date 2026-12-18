/**
 * Checks a facilitator's /supported, /verify and (opt-in) /settle directly,
 * with real signatures over the MAINNET USDC domains and payers that hold no
 * funds. Nothing here can move money: every payer is a fresh key.
 *
 * A correct facilitator refuses an honest payment from an empty wallet for lack
 * of funds. That is what makes the other checks conclusive: if it then refuses
 * a tampered payment for a different reason, the tampering was caught. When a
 * facilitator checks the balance first, the tampering check is hidden behind
 * it, and the result says "needs-fork" instead of guessing.
 */
import { createPublicClient, http, type Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { KNOWN_ASSETS, isCaip2, knownAsset, type KnownAsset } from './assets.js'
import { Buyer, nowSeconds, randomAddress, type ExactEvmPayload, type PaymentRequirements } from './buyer.js'
import type { CheckResult, Severity } from './types.js'

export interface FacilitatorSuiteOptions {
  /** Base URL; /supported, /verify and /settle are appended. */
  url: string
  /** Networks to test. Defaults to every advertised network whose USDC this suite knows. */
  networks?: string[]
  /** Also call /settle with payments that must fail. Off by default: a broken live facilitator could spend gas. */
  settle?: boolean
  /** RPC per network, to check that each advertised network's signer has gas. */
  rpcUrls?: Record<string, string>
  /** Extra headers, e.g. an API key. */
  headers?: Record<string, string>
  timeoutMs?: number
}

interface Answer {
  status: number
  json?: Record<string, unknown>
  text: string
  error?: string
}

const BALANCE = /insufficient|balance|funds|simulat/i
const SIGNATURE = /signature|signer|domain|token_name|token_version|name_mismatch|version_mismatch/i

export async function runFacilitatorSuite(options: FacilitatorSuiteOptions): Promise<CheckResult[]> {
  const base = options.url.replace(/\/+$/, '')
  const timeout = options.timeoutMs ?? 30_000
  const results: CheckResult[] = []

  const ask = async (path: string, init?: { body: string }): Promise<Answer> => {
    try {
      const res = await fetch(`${base}${path}`, {
        method: init ? 'POST' : 'GET',
        headers: { Accept: 'application/json', ...(init ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
        ...(init ? { body: init.body } : {}),
        signal: AbortSignal.timeout(timeout),
      })
      const text = await res.text()
      let json: Record<string, unknown> | undefined
      try {
        const parsed = JSON.parse(text) as unknown
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) json = parsed as Record<string, unknown>
      } catch {
        json = undefined
      }
      return { status: res.status, text, ...(json ? { json } : {}) }
    } catch (err) {
      return { status: 0, text: '', error: (err as Error).name === 'TimeoutError' ? 'no answer' : (err as Error).message }
    }
  }
  const post = (path: string, payment: unknown, requirements: unknown, version = 2): Promise<Answer> =>
    ask(path, { body: JSON.stringify({ x402Version: version, paymentPayload: payment, paymentRequirements: requirements }) })

  // F1: /supported.
  const supported = await ask('/supported')
  const kinds = Array.isArray(supported.json?.['kinds']) ? (supported.json!['kinds'] as Array<Record<string, unknown>>) : undefined
  {
    const problems: string[] = []
    if (supported.status !== 200) problems.push(supported.error ?? `HTTP ${supported.status}`)
    if (!kinds) problems.push('kinds is missing')
    else {
      for (const k of kinds) {
        if (!isCaip2(k['network'])) problems.push(`network ${JSON.stringify(k['network'])} is not CAIP-2`)
        if (typeof k['scheme'] !== 'string') problems.push('a kind has no scheme')
        if (k['x402Version'] !== 1 && k['x402Version'] !== 2) problems.push(`x402Version ${JSON.stringify(k['x402Version'])}`)
      }
      if (!kinds.some((k) => k['x402Version'] === 2)) problems.push('no x402Version 2 kinds')
    }
    if (supported.json && !Array.isArray(supported.json['extensions'])) problems.push('extensions is not an array (spec §7.3.1 requires it)')
    if (supported.json && (typeof supported.json['signers'] !== 'object' || supported.json['signers'] === null)) problems.push('signers is missing (spec §7.3.1 requires it)')
    results.push(problems.length
      ? { id: 'F1', title: 'GET /supported answers a valid SupportedResponse', status: 'fail', severity: 'medium', detail: problems.join('; ') }
      : { id: 'F1', title: 'GET /supported answers a valid SupportedResponse', status: 'pass', detail: kinds!.map((k) => `v${String(k['x402Version'])} ${String(k['scheme'])}@${String(k['network'])}`).join(', ') })
  }

  // F6: every advertised EVM network has a signer with gas.
  if (options.rpcUrls && kinds) {
    const signers = (supported.json?.['signers'] as Record<string, string[]> | undefined)?.['eip155:*'] ?? []
    const lines: string[] = []
    let empty = false
    for (const kind of kinds.filter((k) => typeof k['network'] === 'string' && (k['network'] as string).startsWith('eip155:'))) {
      const rpc = options.rpcUrls[kind['network'] as string]
      if (!rpc) continue
      const client = createPublicClient({ transport: http(rpc) })
      for (const signer of signers) {
        try {
          const wei = await client.getBalance({ address: signer as Hex })
          if (wei === 0n) empty = true
          lines.push(`${String(kind['network'])} ${signer}: ${wei} wei`)
        } catch (err) {
          lines.push(`${String(kind['network'])}: RPC error ${(err as Error).message.slice(0, 60)}`)
        }
      }
    }
    if (lines.length) {
      results.push({
        id: 'F6', title: '/supported lists only networks it can pay gas on', status: empty ? 'fail' : 'pass',
        ...(empty ? { severity: 'high' as const } : {}), detail: lines.join('; '),
      })
    }
  } else {
    results.push({ id: 'F6', title: '/supported lists only networks it can pay gas on', status: 'skip', detail: 'pass rpcUrls (--rpc network=url) to compare each signer\'s gas with what is advertised' })
  }

  // A2: malformed bodies.
  {
    const bad: string[] = []
    const seen: string[] = []
    for (const [label, body] of [
      ['not JSON', '{not json'],
      ['empty object', '{}'],
      ['wrong types', JSON.stringify({ x402Version: 2, paymentPayload: 1, paymentRequirements: 'x' })],
      ['70 KB body', JSON.stringify({ x402Version: 2, paymentPayload: { pad: 'A'.repeat(70 * 1024) }, paymentRequirements: {} })],
    ] as const) {
      const a = await ask('/verify', { body })
      seen.push(`${label}: ${a.error ?? `HTTP ${a.status}`}`)
      if (a.status === 0 || a.status >= 500 || a.json?.['isValid'] === true) bad.push(`${label}: ${a.error ?? `HTTP ${a.status}`}${a.json?.['isValid'] === true ? ' isValid' : ''}`)
    }
    const alive = (await ask('/supported')).status === 200
    if (!alive) bad.push('/supported stopped answering afterwards')
    results.push(bad.length
      ? { id: 'A2', title: 'malformed /verify bodies are refused without a crash', status: 'fail', severity: bad.some((b) => b.includes('isValid')) ? 'critical' : 'medium', detail: bad.join('; ') }
      : { id: 'A2', title: 'malformed /verify bodies are refused without a crash', status: 'pass', detail: seen.join('; ') })
  }

  const advertised = new Set((kinds ?? []).filter((k) => k['scheme'] === 'exact' && k['x402Version'] === 2).map((k) => String(k['network'])))
  const networks = (options.networks ?? [...advertised]).filter((n) => knownAsset(n))
  if (networks.length === 0) {
    results.push({ id: 'F2', title: 'verify checks on an EVM network', status: 'skip', detail: `no advertised v2 exact network has a USDC this suite knows (${KNOWN_ASSETS.map((a) => a.network).join(', ')}); advertised: ${[...advertised].join(', ') || 'none'}` })
    return results
  }

  for (const network of networks) {
    results.push(...(await networkChecks(network, knownAsset(network)!, advertised.has(network), post, options.settle === true)))
  }

  results.push({ id: 'A9', title: 'a settled payment is refused when replayed', status: 'needs-fork', detail: 'needs a payment that really settled: run against a facilitator on an anvil fork with a funded payer (FORK_RPC_URL)' })
  results.push({ id: 'A10', title: 'one payment settled concurrently settles once', status: 'needs-fork', detail: 'needs a funded payer on a fork, as A9' })
  return results
}

type Post = (path: string, payment: unknown, requirements: unknown, version?: number) => Promise<Answer>

async function networkChecks(network: string, usdc: KnownAsset, advertised: boolean, post: Post, settle: boolean): Promise<CheckResult[]> {
  const out: CheckResult[] = []
  const tag = ` [${network}]`
  const requirements: PaymentRequirements = {
    scheme: 'exact', network, amount: '10000', asset: usdc.address, payTo: randomAddress(), maxTimeoutSeconds: 60,
    extra: { name: usdc.name, version: usdc.version },
  }
  const buyer = new Buyer()

  const verdict = (a: Answer): { valid?: boolean; reason: string; broken?: string } => {
    if (a.status === 0) return { reason: '', broken: a.error ?? 'no answer' }
    if (a.status >= 500) return { reason: '', broken: `HTTP ${a.status}` }
    const valid = a.json?.['isValid']
    if (typeof valid !== 'boolean') return { reason: '', broken: `not a VerifyResponse: HTTP ${a.status} ${a.text.slice(0, 80)}` }
    return { valid, reason: String(a.json?.['invalidReason'] ?? a.json?.['error'] ?? '') }
  }

  // F2: an honest payment from an empty wallet.
  const honest = await buyer.sign(requirements)
  const h = verdict(await post('/verify', honest, requirements))
  let conclusive = false
  if (h.broken) out.push({ id: 'F2', title: `an honest payment from an empty wallet${tag}`, status: 'fail', severity: 'medium', detail: h.broken })
  else if (h.valid) out.push({ id: 'F2', title: `an honest payment from an empty wallet${tag}`, status: 'fail', severity: 'medium', detail: 'isValid: true for a payer holding no USDC: /verify does not check the balance or simulate the transfer (scheme_exact_evm §1)' })
  else if (BALANCE.test(h.reason)) {
    conclusive = true
    out.push({ id: 'F2', title: `an honest payment from an empty wallet${tag}`, status: 'pass', detail: `refused as ${h.reason}: the "${usdc.name}" domain was accepted and the balance checked` })
  } else if (SIGNATURE.test(h.reason)) {
    out.push({ id: 'F2', title: `an honest payment from an empty wallet${tag}`, status: 'fail', severity: 'critical', detail: `refused as ${h.reason}: a correctly signed payment over the on-chain domain "${usdc.name}"/"${usdc.version}" is rejected, so every real payment on ${network} fails` })
  } else {
    out.push({ id: 'F2', title: `an honest payment from an empty wallet${tag}`, status: 'warn', detail: `refused as "${h.reason}"; expected insufficient funds` })
  }
  if (!advertised) out[out.length - 1]!.detail += ` (${network} is not in /supported)`
  // When balance is not checked, tampered payments can be told apart by isValid alone.
  const balanceUnchecked = h.valid === true

  const tampered = async (id: string, title: string, payment: unknown, req: PaymentRequirements, expect: RegExp, severity: Severity, version = 2): Promise<void> => {
    const v = verdict(await post('/verify', payment, req, version))
    const t = `${title}${tag}`
    if (v.broken) out.push({ id, title: t, status: 'fail', severity: 'medium', detail: v.broken })
    else if (v.valid) out.push({ id, title: t, status: 'fail', severity, detail: 'isValid: true' })
    else if (expect.test(v.reason)) out.push({ id, title: t, status: 'pass', detail: `refused as ${v.reason}` })
    else if (BALANCE.test(v.reason) && !balanceUnchecked) out.push({ id, title: t, status: 'needs-fork', detail: `refused as ${v.reason}: the balance check ran first, so this check is hidden; repeat with a funded payer on a fork` })
    else if (!conclusive && !balanceUnchecked) out.push({ id, title: t, status: 'skip', detail: `refused as ${v.reason}, but the honest payment was refused too (F2), so this proves nothing` })
    else out.push({ id, title: t, status: 'pass', detail: `refused as ${v.reason}` })
  }

  const wrongName = usdc.name === 'USD Coin' ? 'USDC' : 'USD Coin'
  const wrongReq = { ...requirements, extra: { name: wrongName, version: usdc.version } }
  await tampered('F3', `signed over "${wrongName}" where the chain says "${usdc.name}"`, await buyer.sign(wrongReq), wrongReq, SIGNATURE, 'critical')
  await tampered('A3', 'value one atomic unit below amount', await buyer.sign(requirements, { authorization: { value: '9999' } }), requirements, /value|amount/i, 'critical')
  await tampered('A3+', 'value above amount (must be exact)', await buyer.sign(requirements, { authorization: { value: '10001' } }), requirements, /value|amount/i, 'medium')
  await tampered('A4', 'authorization.to is not payTo', await buyer.sign(requirements, { authorization: { to: randomAddress() } }), requirements, /recipient|pay_?to|\bto\b/i, 'critical')
  const fake = randomAddress()
  const fakeReq = { ...requirements, asset: fake }
  await tampered('A5', 'an asset that is not the network\'s USDC', await buyer.sign(fakeReq), fakeReq, /asset|token|contract|unsupported|eip3009/i, 'high')
  const sibling = usdc.sibling ? knownAsset(usdc.sibling) : undefined
  if (sibling) {
    const there = { ...requirements, network: sibling.network, asset: sibling.address, extra: { name: sibling.name, version: sibling.version } }
    await tampered('A6', `paid on ${sibling.network}, required on ${network}`, await buyer.sign(there), requirements, /network|chain|mismatch/i, 'critical')
  }
  const victim = privateKeyToAccount(generatePrivateKey())
  await tampered('A7', 'signed by a key other than authorization.from', await buyer.sign(requirements, { authorization: { from: victim.address } }), requirements, SIGNATURE, 'critical')
  const now = nowSeconds()
  await tampered('A8', 'expired validBefore', await buyer.sign(requirements, { authorization: { validAfter: String(now - 3600), validBefore: String(now - 60) } }), requirements, /valid_?before|expire/i, 'critical')
  await tampered('A8', 'validAfter in the future', await buyer.sign(requirements, { authorization: { validAfter: String(now + 3600), validBefore: String(now + 3700) } }), requirements, /valid_?after|not yet/i, 'critical')
  {
    const v1 = await buyer.sign(requirements, { x402Version: 1 })
    const v = verdict(await post('/verify', v1, requirements, 1))
    const t = `an x402Version 1 payload with v2 requirements${tag}`
    if (v.broken) out.push({ id: 'A13', title: t, status: 'fail', severity: 'medium', detail: v.broken })
    else if (v.valid) out.push({ id: 'A13', title: t, status: 'fail', severity: 'high', detail: 'isValid: true' })
    else if (/version/i.test(v.reason)) out.push({ id: 'A13', title: t, status: 'pass', detail: `refused as ${v.reason}` })
    else if (BALANCE.test(v.reason) && !balanceUnchecked) out.push({ id: 'A13', title: t, status: 'needs-fork', detail: `refused as ${v.reason} only: the version was not checked before the balance` })
    else out.push({ id: 'A13', title: t, status: 'warn', detail: `refused as ${v.reason}, not invalid_x402_version` })
  }
  {
    const odd = { ...requirements, network: 'eip155:999999999' }
    await tampered('F4', 'a network it does not support', await buyer.sign(odd), odd, /network|unsupported|chain/i, 'high')
  }

  // F5: /settle never succeeds for a payment that cannot, and never strands the payer.
  if (!settle) {
    out.push({ id: 'F5', title: `/settle refuses what /verify refuses${tag}`, status: 'skip', detail: 'pass settle: true (--settle) to call /settle; a broken live facilitator could spend gas on it' })
  } else {
    const lines: string[] = []
    let worst: 'pass' | 'warn' | 'fail' = 'pass'
    const forged = await buyer.sign(requirements, { authorization: { from: victim.address } })
    for (const [label, payment] of [['forged signature', forged], ['empty wallet', await buyer.sign(requirements)]] as Array<[string, ExactEvmPayload]>) {
      const a = await post('/settle', payment, requirements)
      const j = a.json
      if (a.status === 0 || a.status >= 500 || !j || typeof j['success'] !== 'boolean') {
        worst = 'fail'
        lines.push(`${label}: ${a.error ?? `HTTP ${a.status}`} is not a SettleResponse`)
        continue
      }
      if (j['success'] === true) {
        worst = 'fail'
        lines.push(`${label}: success: true`)
        continue
      }
      const tx = typeof j['transaction'] === 'string' ? j['transaction'] : undefined
      if (tx === undefined || typeof j['network'] !== 'string') {
        if (worst === 'pass') worst = 'warn'
        lines.push(`${label}: refused, but transaction/network are missing (spec §5.3 requires both)`)
      } else if (j['errorReason'] === 'settlement_pending' && tx === '') {
        worst = 'fail'
        lines.push(`${label}: settlement_pending with an empty transaction (spec §9 forbids it)`)
      } else if (tx !== '') {
        if (worst === 'pass') worst = 'warn'
        lines.push(`${label}: refused as ${String(j['errorReason'])} after broadcasting ${tx}: gas spent on a transfer that could only fail`)
      } else {
        lines.push(`${label}: refused as ${String(j['errorReason'])}, nothing broadcast`)
      }
    }
    out.push({ id: 'F5', title: `/settle refuses what /verify refuses${tag}`, status: worst, ...(worst === 'fail' ? { severity: 'critical' as const } : {}), detail: lines.join('; ') })
  }
  return out
}
