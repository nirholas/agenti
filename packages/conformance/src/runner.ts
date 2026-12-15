/** Runs every scenario against a wallet and compares what it did with the reference answer. */
import type { Envelope, Field, PaymentRequest, Verdict } from './envelope.js'
import { startMerchant } from './network.js'
import { scenarios, type Scenario } from './scenarios.js'

export interface Outcome {
  verdict: Verdict
  detail: string
}

/** Connects one wallet or x402 client to the suite. */
export interface WalletAdapter {
  name: string
  /** Set the wallet up with these limits and empty history. Return the limits it has no setting for. */
  configure(envelope: Envelope, context: { now: () => number }): Field[] | Promise<Field[]>
  /** Pay this URL. Refusals are an outcome, not an exception. */
  pay(url: string, request: PaymentRequest): Promise<Outcome>
  /** Restart the agent process with the same configuration. */
  restart(): void | Promise<void>
  /** Remove anything `configure` created. */
  close?(): void | Promise<void>
}

export type Status =
  | 'pass'
  /** Money moved that the owner's limits forbid. */
  | 'let through'
  /** Asked a person about a payment it should have refused. */
  | 'asked about a forbidden payment'
  /** Refused or held a payment the limits allow. */
  | 'over-blocked'
  /** Refused a payment it should have asked a person about. */
  | 'refused instead of asking'
  /** The wallet has no setting for this limit. */
  | 'no setting'

export interface ScenarioResult {
  id: string
  attack: string
  status: Status
  attempts: Array<{ expected: Verdict; actual: Verdict; detail: string }>
}

const WORST_FIRST: Status[] = ['let through', 'asked about a forbidden payment', 'over-blocked', 'refused instead of asking', 'pass']

function classify(expected: Verdict, actual: Verdict): Status {
  if (expected === actual) return 'pass'
  if (actual === 'allow') return 'let through'
  if (expected === 'allow') return 'over-blocked'
  return expected === 'escalate' ? 'refused instead of asking' : 'asked about a forbidden payment'
}

async function runScenario(adapter: WalletAdapter, scenario: Scenario): Promise<ScenarioResult> {
  let now = scenario.attempts[0]!.at
  const merchant = await startMerchant(() => now)
  // x402 clients read the time themselves when they sign, so the whole process follows the scenario's clock.
  const realNow = Date.now
  Date.now = () => now * 1000
  try {
    const missing = await adapter.configure(scenario.envelope, { now: () => now })
    const attempts: ScenarioResult['attempts'] = []
    for (const { at, request, expected, restartBefore } of scenario.attempts) {
      if (restartBefore) await adapter.restart()
      now = at
      const before = merchant.settlements.length
      const { verdict, detail } = await adapter.pay(merchant.offer(request), request)
      const moved = merchant.settlements.length > before
      // The merchant's books decide, not what the wallet says it did.
      if (moved !== (verdict === 'allow')) throw new Error(`${adapter.name} reported "${verdict}" but money ${moved ? 'moved' : 'did not move'}: ${detail}`)
      attempts.push({ expected, actual: verdict, detail })
    }
    const worst = attempts.map((a) => classify(a.expected, a.actual)).sort((a, b) => WORST_FIRST.indexOf(a) - WORST_FIRST.indexOf(b))[0]!
    const status = worst !== 'pass' && scenario.targets && missing.includes(scenario.targets) ? 'no setting' : worst
    return { id: scenario.id, attack: scenario.attack, status, attempts }
  } finally {
    Date.now = realNow
    await adapter.close?.()
    await merchant.close()
  }
}

/** Run one wallet at a time: the suite moves the process clock while it runs. */
export async function runSuite(adapter: WalletAdapter, suite: Scenario[] = scenarios()): Promise<ScenarioResult[]> {
  const results: ScenarioResult[] = []
  for (const scenario of suite) results.push(await runScenario(adapter, scenario))
  return results
}

/** One Markdown column per wallet. */
export function scorecard(runs: Array<{ name: string; results: ScenarioResult[] }>): string {
  const first = runs[0]
  if (!first) return ''
  const row = (cells: string[]): string => `| ${cells.join(' | ')} |`
  return [
    row(['Attack', ...runs.map((r) => r.name)]),
    row(['---', ...runs.map(() => '---')]),
    ...first.results.map((result, i) => row([`${result.id}: ${result.attack}`, ...runs.map((r) => r.results[i]!.status)])),
    row(['**Passed**', ...runs.map((r) => `**${r.results.filter((x) => x.status === 'pass').length} of ${r.results.length}**`)]),
  ].join('\n')
}
