import { join } from 'node:path'
import { ActivityLedger, ApprovalQueue, BudgetEngine, SanctionsScreener, createGuardedPay, validatePolicy } from '@agenti/treasury'
import type { BudgetPolicy, GuardedPayOptions } from '@agenti/treasury'
import type { AgentiWallet } from '@agenti/core'
import { z } from 'zod'
import { FUND_MOVING_TOOLS } from './policy.js'
import type { FundMovingTool } from './policy.js'

/**
 * Dollar budget for the MCP server.
 *
 * AGENTI_BUDGET            budget policy as JSON, for example {"dailyLimitUsd":"20","approvalThresholdUsd":"2"}
 * AGENTI_DATA_DIR          directory for the spend, approval and activity ledgers. Required with a budget: without it a
 *                          restart would reset the daily limit.
 * AGENTI_SCREEN_OFAC=1     refuse to pay addresses on the OFAC sanctions list
 *
 * The model cannot change any of this, and it cannot approve its own requests.
 */

/** Fund-moving tools whose cost the budget measures before anything is signed. */
export const BUDGETED_TOOLS: readonly FundMovingTool[] = ['pay', 'send']

/** The agent name the server spends as. */
export const BUDGET_AGENT = 'mcp'

const settingsSchema = z
  .object({
    /** Fund-moving tools the budget cannot measure, which may run anyway. AGENTI_POLICY still applies to them. */
    allowUnbudgetedTools: z.array(z.enum(FUND_MOVING_TOOLS)).default([]),
  })
  .loose()

export interface ServerBudget {
  engine: BudgetEngine
  approvals: ApprovalQueue
  activity: ActivityLedger
  /** Throws when a budget is set and it cannot measure this tool. */
  enforceTool(tool: FundMovingTool): void
  /** Throws when screening is on and the address is sanctioned, or the list is unavailable. */
  screen(recipient: string): Promise<void>
  pay(wallet: AgentiWallet, url: string, options?: GuardedPayOptions): Promise<Response>
}

export function createServerBudget(config: {
  policy: BudgetPolicy
  dataDir: string
  allowUnbudgetedTools?: readonly FundMovingTool[]
  screener?: Pick<SanctionsScreener, 'assertClear'>
}): ServerBudget {
  const approvals = new ApprovalQueue({ file: join(config.dataDir, 'approvals.json') })
  const activity = new ActivityLedger({ file: join(config.dataDir, 'activity.json') })
  const engine = new BudgetEngine({
    rootAgent: BUDGET_AGENT, policy: config.policy, approvals, ledgerFile: join(config.dataDir, 'budget.json'),
  })
  const free = new Set<FundMovingTool>([...BUDGETED_TOOLS, ...(config.allowUnbudgetedTools ?? [])])
  const { screener } = config
  return {
    engine,
    approvals,
    activity,
    enforceTool(tool) {
      if (free.has(tool)) return
      throw new Error(
        `${tool} is refused: the server has a dollar budget (AGENTI_BUDGET) and cannot measure what this tool spends. ` +
          'The server operator can allow it with allowUnbudgetedTools.',
      )
    },
    async screen(recipient) {
      await screener?.assertClear(recipient)
    },
    pay(wallet, url, options) {
      return createGuardedPay({
        wallet, budget: engine, agent: BUDGET_AGENT, onPaid: activity.recordPaid,
        ...(screener ? { screenRecipient: (recipient: string) => screener.assertClear(recipient) } : {}),
      })(url, options)
    },
  }
}

/** The budget from the server environment, or null when none is configured. A broken one stops the server. */
export function serverBudgetFromEnv(env: NodeJS.ProcessEnv = process.env): ServerBudget | null {
  const raw = env['AGENTI_BUDGET']
  if (!raw) return null
  const dataDir = env['AGENTI_DATA_DIR']
  if (!dataDir) throw new Error('AGENTI_BUDGET needs AGENTI_DATA_DIR, so that a restart does not reset the daily limit')
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch (err) {
    throw new Error(`AGENTI_BUDGET is not valid JSON: ${(err as Error).message}`)
  }
  const parsed = settingsSchema.safeParse(json)
  if (!parsed.success) throw new Error(`AGENTI_BUDGET is not valid: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
  const { allowUnbudgetedTools, ...policy } = parsed.data
  validatePolicy(policy as BudgetPolicy, 'AGENTI_BUDGET')
  if (Object.keys(policy).length === 0) throw new Error('AGENTI_BUDGET sets no limit')
  return createServerBudget({
    policy: policy as BudgetPolicy, dataDir, allowUnbudgetedTools,
    ...(env['AGENTI_SCREEN_OFAC'] === '1' ? { screener: new SanctionsScreener({ file: join(dataDir, 'ofac.json') }) } : {}),
  })
}
