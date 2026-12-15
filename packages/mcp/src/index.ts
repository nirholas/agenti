export { createServer, type CreateServerOptions } from './server.js'
export { connectMcp, connectPaidMcp, withAgentiPayments, type PaidMcpClientOptions } from './paid-mcp.js'
export {
  FUND_MOVING_TOOLS,
  PolicyGuard,
  PolicyDeniedError,
  parsePolicy,
  policyGuardFromEnv,
  tradePolicySchema,
  type ActionIntent,
  type FundMovingTool,
  type PolicyDecision,
  type PolicyGuardOptions,
  type TradePolicy,
} from './policy.js'

// Dollar budget with human approvals
export { createServerBudget, serverBudgetFromEnv } from './budget.js'
export type { ServerBudget } from './budget.js'

// Plugins
export { loadPlugins } from './plugins.js'
export type { LoadedPlugins } from './plugins.js'
