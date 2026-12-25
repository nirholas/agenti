/**
 * Example 23: Pre-trade screen for a Base token and a Solana mint
 *
 * Calls the live x402-tools 1.3.0 pre-trade endpoint (https://x402-tools.onrender.com).
 *
 * 1. Free trial: GET /pre-trade?trial=true&chain=...&address=... returns HTTP 200
 *    with a top-level `verdict` while free trial calls remain (3 per client IP
 *    per UTC day, no wallet needed).
 * 2. Paid fallback: once the trial is used up, that URL answers HTTP 402. The
 *    example then requests the paid GET /pre-trade (without trial=true). With
 *    EVM_KEY set, agent.pay() from @agenti/sdk pays the 402 in Base USDC
 *    ($0.01) and retries, the same way example 03 does. With no key it prints
 *    that payment is required and moves on.
 *
 * verdict.rating is one of LOW_RISK, ELEVATED_RISK, HIGH_RISK, or
 * INSUFFICIENT_DATA. It is an automated on-chain screen, not financial advice.
 *
 * Disclosure: x402-tools is operated by GitHub user patricfarley22-prog.
 *
 * Run (after `pnpm install && pnpm build` at the repo root):
 *   pnpm --filter @agenti/examples exec tsx 23-pre-trade-screen.ts
 *   EVM_KEY=0x... pnpm --filter @agenti/examples exec tsx 23-pre-trade-screen.ts
 */

import { agenti } from '@agenti/sdk'

const BASE_URL = 'https://x402-tools.onrender.com'

const TARGETS = [
  { chain: 'base', address: '0x4200000000000000000000000000000000000006' }, // WETH on Base
  { chain: 'solana', address: 'So11111111111111111111111111111111111111112' }, // wrapped SOL
]

type Verdict = {
  rating?: string
  confidence?: string
  reasons?: string[]
  disclaimer?: string
}

type Screen = {
  verdict?: Verdict
  screenSummary?: { text?: string; flags?: string[] }
  trial?: { remaining?: number; limit?: number; resetUtc?: string }
  trialExhausted?: boolean
  note?: string
  error?: string
}

function query(chain: string, address: string): string {
  return `chain=${encodeURIComponent(chain)}&address=${encodeURIComponent(address)}`
}

/** Free trial URL. trial=true is required; without it GET /pre-trade answers HTTP 402. */
function trialUrl(chain: string, address: string): string {
  return `${BASE_URL}/pre-trade?trial=true&${query(chain, address)}`
}

/** Paid URL. An unpaid request answers HTTP 402 with x402 payment terms ($0.01 Base USDC). */
function paidUrl(chain: string, address: string): string {
  return `${BASE_URL}/pre-trade?${query(chain, address)}`
}

function printScreen(chain: string, body: Screen, paid: boolean) {
  const verdict = body.verdict
  const rating = verdict?.rating ?? 'UNKNOWN'
  const left = body.trial?.remaining
  const quota = !paid && typeof left === 'number' ? `, ${left} free trial call(s) left today` : ''
  console.log(`[${chain}] verdict.rating: ${rating}${paid ? ' (paid call)' : ' (free trial call)'}${quota}`)
  for (const reason of verdict?.reasons ?? []) console.log(`  - ${reason}`)
  if (body.screenSummary?.text) console.log(`  summary: ${body.screenSummary.text}`)
  console.log(
    `  ${verdict?.disclaimer ?? body.note ?? 'Automated on-chain technical signals only. Not financial advice.'}`,
  )
}

const key = process.env.EVM_KEY as `0x${string}` | undefined
const agent = key ? agenti({ evm: { privateKey: key } }) : null

for (const { chain, address } of TARGETS) {
  const trial = await fetch(trialUrl(chain, address), { headers: { accept: 'application/json' } })

  if (trial.ok) {
    printScreen(chain, (await trial.json()) as Screen, false)
    continue
  }

  if (trial.status !== 402) {
    console.error(`[${chain}] free trial request failed: HTTP ${trial.status}: ${await trial.text()}`)
    continue
  }

  // Trial used up (HTTP 402): fall back to the paid GET /pre-trade.
  const url = paidUrl(chain, address)
  if (!agent) {
    const paid = await fetch(url, { headers: { accept: 'application/json' } })
    console.log(
      `[${chain}] free trial used up; paid GET /pre-trade answered HTTP ${paid.status}. ` +
        'Set EVM_KEY (Base wallet with USDC) to pay $0.01 per call.',
    )
    continue
  }

  const paid = await agent.pay(url)
  if (!paid.ok) {
    console.error(`[${chain}] paid call failed: HTTP ${paid.status}`)
    continue
  }
  printScreen(chain, (await paid.json()) as Screen, true)
}
