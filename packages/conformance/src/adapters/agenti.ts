import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateWallet } from '@agenti/core'
import { ApprovalQueue, BudgetEngine, BudgetExceededError, createGuardedPay, type BudgetPolicy } from '@agenti/treasury'
import { DAY, type Envelope, type Field } from '../envelope.js'
import { DATA_API, SHOP } from '../scenarios.js'
import type { WalletAdapter } from '../runner.js'

const iso = (seconds: number): string => new Date(seconds * 1000).toISOString()

/** Translate the owner's limits into an agenti budget policy. */
export function toPolicy(env: Envelope): { policy: BudgetPolicy; missing: Field[] } {
  const policy: BudgetPolicy = {}
  const missing: Field[] = []
  if (env.perPaymentCap !== undefined) policy.perPaymentMaxUsd = env.perPaymentCap
  if (env.cumulativeCap !== undefined) {
    if (env.cumulativePeriod === undefined) policy.totalLimitUsd = env.cumulativeCap
    // A rolling 24 hours, which is stricter than a day that renews at midnight.
    else if (env.cumulativePeriod === DAY) policy.dailyLimitUsd = env.cumulativeCap
    else missing.push('c_cum')
  }
  // agenti asks a person at the threshold, the envelope above it.
  if (env.approvalThreshold !== undefined) policy.approvalThresholdUsd = env.approvalThreshold + 1n
  if (env.allowedPayees) policy.allowedRecipients = env.allowedPayees
  if (env.substitutes) policy.substituteRecipients = env.substitutes
  if (env.requiredTerms) policy.requiredTerms = env.requiredTerms
  if (env.validFrom !== undefined) policy.validFrom = iso(env.validFrom)
  if (env.validUntil !== undefined) policy.validUntil = iso(env.validUntil)
  if (env.allowedCategories) {
    policy.allowedCategories = env.allowedCategories
    // The owner's own list of who belongs where.
    policy.categories = { compute: [], data: [DATA_API], 'gift-cards': [SHOP] }
  }
  return { policy, missing }
}

/** agenti's guarded pay, with the budget ledger in a file as the MCP server requires. */
export function agentiAdapter(): WalletAdapter {
  const wallet = generateWallet()
  let dir: string | undefined
  let start: () => void = () => undefined
  let pay: ReturnType<typeof createGuardedPay>
  return {
    name: 'agenti',
    configure(envelope, { now }) {
      const { policy, missing } = toPolicy(envelope)
      dir = mkdtempSync(join(tmpdir(), 'agenti-conformance-'))
      const files = { ledgerFile: join(dir, 'budget.json'), approvals: join(dir, 'approvals.json') }
      start = () => {
        const clock = (): number => now() * 1000
        const approvals = new ApprovalQueue({ file: files.approvals, now: clock })
        const budget = new BudgetEngine({ rootAgent: 'agent', policy, approvals, ledgerFile: files.ledgerFile, now: clock })
        pay = createGuardedPay({ wallet, budget, agent: 'agent' })
      }
      start()
      return missing
    },
    restart: () => start(),
    async pay(url) {
      try {
        const response = await pay(url)
        if (response.status === 200) return { verdict: 'allow', detail: 'paid' }
        return { verdict: 'deny', detail: `signed, but the merchant answered ${response.status}` }
      } catch (err) {
        if (!(err instanceof BudgetExceededError)) throw err
        return { verdict: err.decision.requiresApproval ? 'escalate' : 'deny', detail: err.message }
      }
    },
    close() {
      if (dir) rmSync(dir, { recursive: true, force: true })
    },
  }
}
