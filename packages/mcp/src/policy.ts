import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { z } from 'zod'

/**
 * Pre-trade policy for the MCP server.
 *
 * The operator sets limits in the server environment (AGENTI_POLICY or
 * AGENTI_POLICY_FILE). Every tool that can move funds or sign is checked
 * against them before anything is signed or sent. A denial names the rule
 * that blocked it, is written to an audit line, and comes back to the model
 * as a tool error. The model cannot change the policy: it lives in the
 * server process, not in any tool argument.
 */

/** Every tool that moves funds or produces a signature. Each one is policy-checked before it runs. */
export const FUND_MOVING_TOOLS = [
  'pay',
  'send',
  'call_mcp_tool',
  'sign_message',
  'bnb_transfer',
  'bnb_swap',
  'solana_swap',
  'solana_transfer',
  'solana_deploy_token',
  'solana_stake',
  'pump_buy',
  'pump_sell',
  'gmgn_copy_trade',
  'jupiter_swap',
] as const

export type FundMovingTool = (typeof FUND_MOVING_TOOLS)[number]

/** Wrapped SOL. Spending it is spending SOL, so it counts against the SOL limits and is never subject to the token lists. */
export const WRAPPED_SOL_MINT = 'So11111111111111111111111111111111111111112'

const toolName = z.enum(FUND_MOVING_TOOLS)
const positive = z.number().positive().finite()

export const tradePolicySchema = z
  .object({
    /** Only these fund-moving tools may run. Omit to allow all of them (subject to the other rules). */
    allowedTools: z.array(toolName).optional(),
    /** These fund-moving tools never run. */
    deniedTools: z.array(toolName).optional(),
    /** Most SOL one action may spend (buys, swaps from SOL, SOL transfers, staking). */
    maxSolPerTrade: positive.optional(),
    /** Most SOL all approved actions may spend in a rolling 24 hours. */
    maxSolPerDay: positive.optional(),
    /** Highest slippage tolerance an action may request, in basis points (100 = 1%). */
    maxSlippageBps: z.number().int().min(1).max(10_000).optional(),
    /** Only these tokens (Solana mints or EVM contract addresses) may be bought, sold, swapped or sent. SOL itself is always allowed. */
    allowedTokens: z.array(z.string().min(1)).optional(),
    /** These tokens may never be bought, sold, swapped or sent. */
    deniedTokens: z.array(z.string().min(1)).optional(),
    /** Most of a given token one action may spend, in human units, keyed by mint or contract address. */
    maxTokenAmount: z.record(z.string().min(1), positive).optional(),
    /** Transfers may only go to these addresses. */
    allowedRecipients: z.array(z.string().min(1)).optional(),
    /** Most an x402 payment (pay, call_mcp_tool) may cost, in the asset's smallest unit ("1000000" = 1 USDC). */
    maxPaymentAmount: z.string().regex(/^\d+$/, 'maxPaymentAmount must be an integer string in the asset\'s smallest unit').optional(),
  })
  .strict()

export type TradePolicy = z.infer<typeof tradePolicySchema>

/** What an action is about to do, described in the terms the policy checks. */
export interface ActionIntent {
  tool: FundMovingTool
  /** SOL leaving the wallet, in SOL. */
  solSpent?: number
  /** A non-SOL token leaving the wallet, with its amount in human units. */
  tokenSpent?: { token: string; amount: number }
  /** Every non-SOL token the action touches (spent or acquired). */
  tokens?: string[]
  slippageBps?: number
  recipient?: string
}

export interface PolicyDecision {
  allowed: boolean
  tool: FundMovingTool
  /** The rule that blocked the action, in plain words. Present when denied. */
  reason?: string
}

/** EVM addresses are case-insensitive; Solana addresses are base58 and case-sensitive. */
function normalizeAddress(address: string): string {
  return /^0x[0-9a-fA-F]+$/.test(address) ? address.toLowerCase() : address
}

function isSol(token: string): boolean {
  return token === WRAPPED_SOL_MINT || token.toUpperCase() === 'SOL'
}

const DAY_MS = 24 * 60 * 60 * 1000

interface SpendEntry { at: number; sol: number }

export interface PolicyGuardOptions {
  /** File that keeps the rolling 24-hour SOL spend across server restarts. */
  ledgerPath?: string
  /** File that receives one JSON line per decision, in addition to stderr. */
  auditLogPath?: string
  /** Clock, for tests. */
  now?: () => number
  /** Where audit lines go. Defaults to stderr, which an MCP stdio transport leaves free. */
  writeAudit?: (line: string) => void
}

export class PolicyDeniedError extends Error {
  constructor(readonly decision: PolicyDecision) {
    super(
      `Policy denied ${decision.tool}: ${decision.reason}. ` +
        'This limit is set by the server operator (AGENTI_POLICY) and cannot be changed from a tool call.',
    )
    this.name = 'PolicyDeniedError'
  }
}

export class PolicyGuard {
  private readonly allowedTokens: Set<string> | undefined
  private readonly deniedTokens: Set<string>
  private readonly allowedRecipients: Set<string> | undefined
  private readonly maxTokenAmount: Map<string, number>
  private readonly now: () => number
  private readonly writeAudit: (line: string) => void
  private spends: SpendEntry[]

  constructor(readonly policy: TradePolicy, private readonly options: PolicyGuardOptions = {}) {
    const norm = (list?: string[]) => (list ? new Set(list.map(normalizeAddress)) : undefined)
    this.allowedTokens = norm(policy.allowedTokens)
    this.deniedTokens = norm(policy.deniedTokens) ?? new Set()
    this.allowedRecipients = norm(policy.allowedRecipients)
    this.maxTokenAmount = new Map(Object.entries(policy.maxTokenAmount ?? {}).map(([k, v]) => [normalizeAddress(k), v]))
    this.now = options.now ?? Date.now
    this.writeAudit = options.writeAudit ?? ((line) => process.stderr.write(line + '\n'))
    this.spends = this.loadLedger()
  }

  /** Tool-level check: is this fund-moving tool permitted at all? Records nothing. */
  checkTool(tool: FundMovingTool): PolicyDecision {
    const { allowedTools, deniedTools } = this.policy
    if (deniedTools?.includes(tool)) return { allowed: false, tool, reason: `${tool} is in deniedTools` }
    if (allowedTools && !allowedTools.includes(tool)) return { allowed: false, tool, reason: `${tool} is not in allowedTools` }
    return { allowed: true, tool }
  }

  /** Evaluate an action against every rule without recording it. */
  evaluate(intent: ActionIntent): PolicyDecision {
    const { tool } = intent
    const deny = (reason: string): PolicyDecision => ({ allowed: false, tool, reason })

    const toolDecision = this.checkTool(tool)
    if (!toolDecision.allowed) return toolDecision

    // An amount the policy cannot read is refused rather than compared: NaN passes every limit check.
    for (const amount of [intent.solSpent, intent.tokenSpent?.amount]) {
      if (amount !== undefined && !(Number.isFinite(amount) && amount >= 0)) return deny(`the amount ${String(amount)} is not a valid number`)
    }

    for (const raw of intent.tokens ?? []) {
      if (isSol(raw)) continue
      const token = normalizeAddress(raw)
      if (this.deniedTokens.has(token)) return deny(`token ${raw} is in deniedTokens`)
      if (this.allowedTokens && !this.allowedTokens.has(token)) return deny(`token ${raw} is not in allowedTokens`)
    }

    const { maxSlippageBps, maxSolPerTrade, maxSolPerDay } = this.policy
    if (maxSlippageBps !== undefined && intent.slippageBps !== undefined && intent.slippageBps > maxSlippageBps) {
      return deny(`slippage ${intent.slippageBps} bps exceeds maxSlippageBps ${maxSlippageBps}`)
    }

    if (this.allowedRecipients && intent.recipient !== undefined && !this.allowedRecipients.has(normalizeAddress(intent.recipient))) {
      return deny(`recipient ${intent.recipient} is not in allowedRecipients`)
    }

    const sol = intent.solSpent ?? 0
    if (maxSolPerTrade !== undefined && sol > maxSolPerTrade) {
      return deny(`spending ${sol} SOL exceeds maxSolPerTrade ${maxSolPerTrade}`)
    }
    if (maxSolPerDay !== undefined && sol > 0) {
      const spent = this.spentInLastDay()
      if (spent + sol > maxSolPerDay) {
        return deny(`spending ${sol} SOL would bring the last 24 hours to ${round(spent + sol)} SOL, over maxSolPerDay ${maxSolPerDay}`)
      }
    }

    if (intent.tokenSpent && !isSol(intent.tokenSpent.token)) {
      const cap = this.maxTokenAmount.get(normalizeAddress(intent.tokenSpent.token))
      if (cap !== undefined && intent.tokenSpent.amount > cap) {
        return deny(`spending ${intent.tokenSpent.amount} of ${intent.tokenSpent.token} exceeds its maxTokenAmount ${cap}`)
      }
    }

    return { allowed: true, tool }
  }

  /**
   * Check an action and, when allowed, count its SOL against the daily limit.
   * Throws PolicyDeniedError when denied. Call this before signing anything.
   */
  enforce(intent: ActionIntent): void {
    const decision = this.evaluate(intent)
    this.audit(decision, intent)
    if (!decision.allowed) throw new PolicyDeniedError(decision)
    if (intent.solSpent && intent.solSpent > 0) this.recordSpend(intent.solSpent)
  }

  /** Enforce the tool-level rule only (used for every fund-moving tool at registration). */
  enforceTool(tool: FundMovingTool): void {
    const decision = this.checkTool(tool)
    if (!decision.allowed) {
      this.audit(decision, { tool })
      throw new PolicyDeniedError(decision)
    }
  }

  /**
   * The cap for an x402 payment. Returns the amount to pass as maxAmount:
   * the caller's own cap when it is within the policy, the policy cap when the
   * caller gave none, and throws when the caller asked for more than the policy allows.
   */
  paymentCap(tool: 'pay' | 'call_mcp_tool', requested: string | undefined): string | undefined {
    const cap = this.policy.maxPaymentAmount
    if (cap === undefined) return requested
    if (requested !== undefined && BigInt(requested) > BigInt(cap)) {
      const decision: PolicyDecision = { allowed: false, tool, reason: `max_amount ${requested} exceeds maxPaymentAmount ${cap}` }
      this.audit(decision, { tool })
      throw new PolicyDeniedError(decision)
    }
    const effective = requested ?? cap
    this.audit({ allowed: true, tool }, { tool })
    return effective
  }

  /** SOL counted against maxSolPerDay over the last 24 hours. */
  spentInLastDay(): number {
    const since = this.now() - DAY_MS
    return round(this.spends.filter((s) => s.at > since).reduce((sum, s) => sum + s.sol, 0))
  }

  private recordSpend(sol: number): void {
    const since = this.now() - DAY_MS
    this.spends = [...this.spends.filter((s) => s.at > since), { at: this.now(), sol }]
    if (this.options.ledgerPath) writeFileSync(this.options.ledgerPath, JSON.stringify(this.spends))
  }

  private loadLedger(): SpendEntry[] {
    const path = this.options.ledgerPath
    if (!path || !existsSync(path)) return []
    const parsed = z.array(z.object({ at: z.number(), sol: z.number() })).safeParse(JSON.parse(readFileSync(path, 'utf8')))
    if (!parsed.success) throw new Error(`AGENTI_POLICY_LEDGER at ${path} is not a valid spend ledger; fix or delete it`)
    return parsed.data
  }

  private audit(decision: PolicyDecision, intent: ActionIntent): void {
    const line = JSON.stringify({
      agenti_policy: decision.allowed ? 'allow' : 'deny',
      at: new Date(this.now()).toISOString(),
      tool: decision.tool,
      ...(decision.reason ? { reason: decision.reason } : {}),
      intent,
    })
    this.writeAudit(line)
    if (this.options.auditLogPath) appendFileSync(this.options.auditLogPath, line + '\n')
  }
}

function round(n: number): number {
  return Math.round(n * 1e9) / 1e9
}

/** Parse and validate a policy. Throws with the exact problem, so a broken policy stops the server instead of running unguarded. */
export function parsePolicy(json: string, source: string): TradePolicy {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch (err) {
    throw new Error(`${source} is not valid JSON: ${(err as Error).message}`)
  }
  const parsed = tradePolicySchema.safeParse(raw)
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')
    throw new Error(`${source} is not a valid policy: ${problems}`)
  }
  return parsed.data
}

/**
 * Build the guard from the server environment, or return null when no policy is configured.
 *
 * AGENTI_POLICY        policy as inline JSON
 * AGENTI_POLICY_FILE   path to a policy JSON file (used when AGENTI_POLICY is not set)
 * AGENTI_POLICY_LEDGER optional path that keeps the rolling 24-hour SOL spend across restarts
 * AGENTI_POLICY_AUDIT_LOG optional path that receives one JSON line per decision
 */
export function policyGuardFromEnv(env: NodeJS.ProcessEnv = process.env): PolicyGuard | null {
  const inline = env['AGENTI_POLICY']
  const file = env['AGENTI_POLICY_FILE']
  let policy: TradePolicy
  if (inline) policy = parsePolicy(inline, 'AGENTI_POLICY')
  else if (file) {
    if (!existsSync(file)) throw new Error(`AGENTI_POLICY_FILE points to ${file}, which does not exist`)
    policy = parsePolicy(readFileSync(file, 'utf8'), `AGENTI_POLICY_FILE (${file})`)
  } else return null

  const ledgerPath = env['AGENTI_POLICY_LEDGER']
  const auditLogPath = env['AGENTI_POLICY_AUDIT_LOG']
  return new PolicyGuard(policy, {
    ...(ledgerPath ? { ledgerPath } : {}),
    ...(auditLogPath ? { auditLogPath } : {}),
  })
}
