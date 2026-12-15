import { agenti, getAllBalances, getChainInfo, findToken, resolveRecipient } from '@agenti/sdk'
import type { AgentiInstance } from '@agenti/sdk'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { RegistryClient, createDidResolver, evaluateTrust, fetchAgentDocument, formatUsd, verifyPayment } from '@agenti/trust'
import type { TrustInput } from '@agenti/trust'
import { formatMicros, toMicros } from '@agenti/treasury'
import type { GroupBy } from '@agenti/treasury'
import { z } from 'zod'
import { BUDGET_AGENT } from './budget.js'
import type { ServerBudget } from './budget.js'
import type { ActionIntent } from './policy.js'

const reply = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, (_key, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2) }],
})

const GROUPS = ['counterparty', 'merchant', 'category', 'network', 'day', 'month'] as const satisfies readonly GroupBy[]

const DOLLAR_TOKENS = new Set(['USDC', 'USDT'])

export interface AgentToolDeps {
  budget: ServerBudget | null
  /** Operator policy check. Throws when the action is not allowed. */
  enforce: (intent: ActionIntent) => void
  /** The agent that signs, built from the server's keys. Throws when there is no key for the chain. */
  signer: (kind: 'evm' | 'solana') => AgentiInstance
}

/** Balances, names and transfers on every supported chain, choosing whom to pay, and staying inside the operator's budget. */
export function registerAgentTools(server: McpServer, deps: AgentToolDeps): void {
  server.tool(
    'get_all_balances',
    'Balances of native coins, USDC and USDT on every supported mainnet in one call. Chains that could not be read are listed under errors: their balance is unknown, not zero.',
    {
      evm_address: z.string().optional().describe('EVM address to read. Defaults to the server wallet.'),
      solana_address: z.string().optional().describe('Solana address to read. Defaults to the server wallet.'),
      chains: z.array(z.string()).optional().describe('Only these chains, for example ["base", "solana"]. Default: all mainnets.'),
      tokens: z.array(z.string()).optional().describe('Only these symbols, for example ["USDC"]'),
    },
    async ({ evm_address, solana_address, chains, tokens }) => {
      const own = (kind: 'evm' | 'solana'): string | undefined => {
        try {
          return deps.signer(kind).wallet[kind].address
        } catch {
          return undefined
        }
      }
      const defaults = !evm_address && !solana_address
      const evm = evm_address ?? (defaults ? own('evm') : undefined)
      const solana = solana_address ?? (defaults ? own('solana') : undefined)
      if (!evm && !solana) throw new Error('Pass evm_address or solana_address: the server has no wallet configured')
      return reply(await getAllBalances({
        ...(evm ? { evmAddress: evm } : {}), ...(solana ? { solanaAddress: solana } : {}),
        ...(chains ? { chains: chains.map((c) => getChainInfo(c).key) } : {}), ...(tokens ? { tokens } : {}),
      }))
    },
  )

  server.tool(
    'resolve_name',
    'Resolve an ENS (.eth) or Solana (.sol) name to the address that would be paid',
    {
      name: z.string().min(1).describe('Name such as vitalik.eth or bonfida.sol, or an address to check'),
      chain: z.string().optional().describe('Chain the money would move on. ENS names can point to different addresses per chain.'),
    },
    async ({ name, chain }) => reply(await resolveRecipient(name, chain ? { chain: getChainInfo(chain).key } : {})),
  )

  server.tool(
    'send',
    'Send a native coin, USDC, USDT or another token from the agent wallet to an address, .eth or .sol name. This moves real money and cannot be undone.',
    {
      to: z.string().min(1).describe('Address, .eth name or .sol name'),
      amount: z.string().regex(/^\d+(\.\d+)?$/).describe('Amount in whole tokens, for example "1.5"'),
      token: z.string().default('USDC').describe('Symbol, contract address, mint, or "native" for the chain\'s own coin'),
      chain: z.string().describe('Chain to send on, for example base, arbitrum, polygon or solana'),
      approval_id: z.string().optional().describe('Approved request id from request_payment_approval, when the budget asked for a person'),
    },
    async ({ to, amount, token, chain, approval_id }) => {
      const info = getChainInfo(chain)
      const agent = deps.signer(info.kind)
      // Resolve once and send to that address, so the checks cover the address that gets paid.
      const recipient = await resolveRecipient(to, { chain: info.key })
      const known = findToken(info, token)
      const isSol = info.kind === 'solana' && known?.address === 'native'
      const tokenId = known && known.address !== 'native' ? known.address : (known?.symbol ?? token)
      deps.enforce({
        tool: 'send', recipient: recipient.address,
        ...(isSol ? { solSpent: Number(amount) } : { tokenSpent: { token: tokenId, amount: Number(amount) }, tokens: [tokenId] }),
      })
      const transfer = { to: recipient.address, amount, token: known?.address ?? token, chain: info.key }
      const { budget } = deps
      if (!budget) return reply({ ...(await agent.send(transfer)), ...(recipient.name ? { name: recipient.name } : {}) })

      if (!known || !DOLLAR_TOKENS.has(known.symbol)) {
        throw new Error(`The budget counts dollars and can only measure USDC and USDT, not ${token} on ${info.key}`)
      }
      await budget.screen(recipient.address)
      const reservation = budget.engine.reserve({
        agent: BUDGET_AGENT, amountUsd: toMicros(amount), recipient: recipient.address, network: info.caip2, category: 'transfer',
        ...(approval_id ? { approvalId: approval_id } : {}),
      })
      // A failed send can still have moved money, so once it starts the amount stays counted.
      const record = (txHash?: string): void => {
        budget.engine.commit(reservation.id, txHash ? { txHash } : {})
        budget.activity.record({
          direction: 'spend', agent: BUDGET_AGENT, amountUsd: toMicros(amount), counterparty: recipient.address, network: info.caip2,
          asset: known.address, category: 'transfer', confirmed: txHash !== undefined, ...(txHash ? { txHash } : {}),
        })
      }
      try {
        const result = await agent.send(transfer)
        record(result.hash)
        return reply({ ...result, ...(recipient.name ? { name: recipient.name } : {}) })
      } catch (err) {
        record()
        throw err
      }
    },
  )

  const requireBudget = (): ServerBudget => {
    if (!deps.budget) throw new Error('The server operator has not set a budget (AGENTI_BUDGET)')
    return deps.budget
  }

  server.tool('budget_status', 'Limits the operator set for this agent and what it has spent so far, in US dollars', {}, async () => {
    const { engine } = requireBudget()
    const spent = engine.spent(BUDGET_AGENT)
    return reply({
      limits: engine.describe().find((a) => a.agent === BUDGET_AGENT)?.policies,
      spentUsd: { session: formatMicros(spent.sessionMicros), last24h: formatMicros(spent.last24hMicros), total: formatMicros(spent.totalMicros) },
    })
  })

  server.tool(
    'spending_report',
    'What this agent spent and earned, grouped by payee, host, category, network, day or month',
    {
      group_by: z.enum(GROUPS).default('merchant').describe('How to group the totals'),
      days: z.number().int().min(1).max(3650).default(30).describe('How many days back to look'),
    },
    async ({ group_by, days }) => {
      const { activity } = requireBudget()
      const filter = { since: Date.now() - days * 86_400_000 }
      return reply({ days, totals: activity.totals(filter), groups: activity.groupBy(group_by, filter) })
    },
  )

  server.tool(
    'request_payment_approval',
    'Ask a person to approve one payment the budget will not allow on its own. Use the exact amount, payee and network from the payment terms, then poll get_payment_approval.',
    {
      amount_usd: z.string().regex(/^\d+(\.\d{1,6})?$/).describe('Exact price in dollars, for example "2.50"'),
      recipient: z.string().min(1).describe('payTo address from the payment terms'),
      network: z.string().min(1).describe('CAIP-2 network, for example eip155:8453'),
      reason: z.string().min(1).max(2000).describe('Why the payment is needed. The person deciding reads this.'),
      resource: z.string().url().optional().describe('URL being paid for'),
    },
    async ({ amount_usd, recipient, network, reason, resource }) => {
      const request = requireBudget().approvals.request({
        agent: BUDGET_AGENT, amountUsd: amount_usd, recipient, network, reason, ...(resource ? { resource } : {}),
      })
      return reply({ id: request.id, status: request.status, expiresAt: new Date(request.expiresAt).toISOString() })
    },
  )

  server.tool('get_payment_approval', 'Whether a person has decided on an approval request', { id: z.string().min(1).describe('Request id from request_payment_approval') }, async ({ id }) => {
    const request = requireBudget().approvals.get(id)
    if (!request) throw new Error(`No approval request ${id}`)
    return reply({ id: request.id, status: request.status, expiresAt: new Date(request.expiresAt).toISOString() })
  })

  server.tool(
    'check_agent',
    "Read a site's agent document (/.well-known/agent.json) and judge whether its payment address is safe to pay. Returns allow, review or block with reasons.",
    {
      site: z.string().url().describe('Site of the agent, for example https://agent.example'),
      pay_to: z.string().min(1).describe('Address the payment terms ask you to pay'),
    },
    async ({ site, pay_to }) => {
      const domain = new URL(site).hostname
      const input: TrustInput = { subject: { wallets: [pay_to], domain } }
      let published: { name: string; signed: boolean; listsPayTo: boolean } | { error: string }
      try {
        const { document, signed } = await fetchAgentDocument(site)
        const same = (a: string, b: string): boolean => a === b || (a.startsWith('0x') && a.toLowerCase() === b.toLowerCase())
        const listsPayTo = document.payments.accounts.some((id) => same(id.split(':').at(-1) ?? '', pay_to))
        published = { name: document.name, signed, listsPayTo }
        // A signature only vouches for the accounts the document names.
        input.documentSigned = signed && listsPayTo
      } catch (err) {
        published = { error: (err as Error).message }
      }
      const report = evaluateTrust(input)
      const mismatch = 'listsPayTo' in published && !published.listsPayTo
      return reply({
        ...report,
        ...(mismatch && report.verdict === 'allow' ? { verdict: 'review' } : {}),
        ...(mismatch ? { warning: `${domain} does not list ${pay_to} as one of its payment addresses` } : {}),
        document: published,
      })
    },
  )

  server.tool(
    'search_agent_registry',
    'Search an agent registry for paid agents by capability, network and price. Signed listings are verified before they are returned.',
    {
      registry_url: z.string().url().optional().describe('Registry to search. Defaults to AGENTI_REGISTRY_URL on the server.'),
      q: z.string().optional().describe('Free-text search'),
      capability: z.string().optional().describe('Capability the agent must list, for example translation'),
      network: z.string().optional().describe('CAIP-2 network, for example eip155:8453'),
      max_price: z.string().regex(/^\d+(\.\d{1,6})?$/).optional().describe('Highest price per call in dollars'),
      signed_only: z.boolean().default(true).describe('Leave out listings no wallet signed'),
    },
    async ({ registry_url, q, capability, network, max_price, signed_only }) => {
      const url = registry_url ?? process.env['AGENTI_REGISTRY_URL']
      if (!url) throw new Error('Pass registry_url, or set AGENTI_REGISTRY_URL on the server')
      const hits = await new RegistryClient(url).search({
        ...(q ? { q } : {}), ...(capability ? { capability } : {}), ...(network ? { network } : {}),
        ...(max_price ? { maxPrice: max_price } : {}), signedOnly: signed_only,
      })
      return reply(hits)
    },
  )

  server.tool('resolve_did', 'Resolve a did:pkh or did:web identifier to its DID document', { did: z.string().startsWith('did:').describe('did:pkh or did:web identifier') }, async ({ did }) =>
    reply(await createDidResolver().resolve(did)))

  server.tool(
    'verify_payment',
    'Confirm on chain that one wallet paid another in a known dollar stablecoin. The amount and time come from the chain.',
    {
      network: z.string().describe('CAIP-2 network, for example eip155:8453'),
      transaction: z.string().describe('Transaction hash or Solana signature'),
      payer: z.string().describe('Wallet that paid'),
      payee: z.string().describe('Wallet that was paid'),
      asset: z.string().describe('Token contract or mint address'),
    },
    async (claim) => {
      const payment = await verifyPayment(claim)
      return reply({ ...payment, usd: formatUsd(payment.usdMicros), paidAt: new Date(payment.paidAt * 1000).toISOString() })
    },
  )
}
