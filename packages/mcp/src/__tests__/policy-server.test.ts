import { beforeEach, describe, expect, it, vi } from 'vitest'

// Capture the handlers the server registers, so each tool can be called directly.
const { handlers, sdk } = vi.hoisted(() => ({
  handlers: {} as Record<string, (args: Record<string, unknown>) => Promise<{ content: Array<{ type: string; text: string }> }>>,
  sdk: {
    buy: vi.fn(),
    sell: vi.fn(),
    jupiterSwap: vi.fn(),
    swapBnbTokens: vi.fn(),
    bnbTransfer: vi.fn(),
    kitTrade: vi.fn(),
    kitStake: vi.fn(),
    kitDeploy: vi.fn(),
    signMessage: vi.fn(),
    pay: vi.fn(),
    getWalletTrades: vi.fn(),
  },
}))

vi.mock('@modelcontextprotocol/sdk/server/mcp.js', () => ({
  McpServer: class {
    tool(name: string, ...rest: unknown[]) {
      handlers[name] = rest[rest.length - 1] as (typeof handlers)[string]
    }
  },
}))

// Every function that would sign or send is a spy: the tests assert that a
// denied action never reaches one of them.
vi.mock('@agenti/sdk', async (importOriginal) => {
  const real = await importOriginal<typeof import('@agenti/sdk')>()
  return {
    ...real,
    buy: sdk.buy,
    sell: sdk.sell,
    jupiterSwap: sdk.jupiterSwap,
    swapBnbTokens: sdk.swapBnbTokens,
    signMessage: sdk.signMessage,
    getWalletTrades: sdk.getWalletTrades,
    getPriorityFee: vi.fn(async () => 1000),
    bnb: () => ({ transfer: sdk.bnbTransfer }),
    agenti: () => ({ pay: sdk.pay }),
    createSolanaAgentKit: () => ({ trade: sdk.kitTrade, stake: sdk.kitStake, deployToken: sdk.kitDeploy }),
  }
})

vi.mock('../paid-mcp.js', () => ({
  connectMcp: vi.fn(),
  connectPaidMcp: vi.fn(async () => {
    throw new Error('connectPaidMcp must not be reached in these tests')
  }),
}))

import { Keypair } from '@solana/web3.js'
import { createServer } from '../server.js'
import { FUND_MOVING_TOOLS, PolicyGuard, type TradePolicy } from '../policy.js'

const MINT = 'THREEsynthetic1111111111111111111111111111'
const OTHER_MINT = 'BSyntheticMint2222222222222222222222222222'
const WSOL = 'So11111111111111111111111111111111111111112'
const RECIPIENT = Keypair.generate().publicKey.toBase58()
const BEP20 = '0x55d398326f99059ff775485246999027b3197955'

/** Valid arguments for every fund-moving tool, as the model would send them. */
const ARGS: Record<(typeof FUND_MOVING_TOOLS)[number], Record<string, unknown>> = {
  pay: { url: 'https://paid.example/resource', method: 'GET' },
  send: { to: '0x000000000000000000000000000000000000dEaD', amount: '1', token: 'USDC', chain: 'base' },
  call_mcp_tool: { server_url: 'https://paid.example/mcp', tool: 'lookup' },
  sign_message: { message: 'hello' },
  bnb_transfer: { token_address: BEP20, to: '0x000000000000000000000000000000000000dEaD', amount: '1', decimals: 18 },
  bnb_swap: { token_in: BEP20, token_out: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c', amount_in: '1', decimals_in: 18, slippage_bps: 50 },
  solana_swap: { input_mint: WSOL, output_mint: MINT, amount: 0.1, slippage_bps: 100, priority_level: 'medium' },
  solana_transfer: { to: RECIPIENT, amount: 0.1, priority_level: 'medium' },
  solana_deploy_token: { name: 'Synthetic', uri: 'https://example.com/meta.json', symbol: 'SYN', decimals: 9 },
  solana_stake: { amount: 0.1 },
  pump_buy: { mint: MINT, sol_amount: 0.1, slippage: 5, priority_fee: 0 },
  pump_sell: { mint: MINT, token_amount: 1000, slippage: 5 },
  gmgn_copy_trade: { wallet: RECIPIENT, sol_amount: 0.1, sell_pct: 100, dry_run: false },
  jupiter_swap: { input_mint: WSOL, output_mint: MINT, amount: 0.1, input_decimals: 9, slippage_bps: 50, priority_level: 'medium' },
}

function serverWith(policy: TradePolicy) {
  for (const key of Object.keys(handlers)) delete handlers[key]
  createServer({ policy: new PolicyGuard(policy, { writeAudit: () => {} }) })
}

function noSpyCalled() {
  for (const spy of Object.values(sdk)) {
    if (spy === sdk.getWalletTrades) continue
    expect(spy).not.toHaveBeenCalled()
  }
}

beforeEach(() => {
  for (const spy of Object.values(sdk)) spy.mockReset()
  sdk.buy.mockResolvedValue({ signature: 'sig', explorerUrl: 'https://solscan.io/tx/sig' })
  sdk.getWalletTrades.mockResolvedValue([{ side: 'buy', mint: OTHER_MINT, token_amount: 5000 }])
  process.env['AGENTI_SOLANA_PRIVATE_KEY'] = Buffer.from(Keypair.generate().secretKey).toString('hex')
  process.env['AGENTI_EVM_PRIVATE_KEY'] = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
})

describe('pre-trade policy in the MCP server (#92)', () => {
  it('registers every tool the policy treats as fund-moving, so none escapes it by a rename', () => {
    serverWith({})
    for (const tool of FUND_MOVING_TOOLS) expect(handlers[tool], tool).toBeTypeOf('function')
  })

  it.each(FUND_MOVING_TOOLS)('%s cannot run when the policy does not allow it, and nothing is signed', async (tool) => {
    serverWith({ allowedTools: [] })
    await expect(handlers[tool]!(ARGS[tool])).rejects.toThrow(`Policy denied ${tool}: ${tool} is not in allowedTools`)
    noSpyCalled()
  })

  it('blocks a pump buy over maxSolPerTrade before signing and lets one under it through', async () => {
    serverWith({ maxSolPerTrade: 0.05 })
    await expect(handlers['pump_buy']!(ARGS.pump_buy)).rejects.toThrow('spending 0.1 SOL exceeds maxSolPerTrade 0.05')
    expect(sdk.buy).not.toHaveBeenCalled()

    serverWith({ maxSolPerTrade: 0.5 })
    await handlers['pump_buy']!(ARGS.pump_buy)
    expect(sdk.buy).toHaveBeenCalledOnce()
  })

  it('counts SOL swapped through Jupiter as SOL spent, and token sales against maxTokenAmount', async () => {
    serverWith({ maxSolPerTrade: 0.05, maxTokenAmount: { [MINT]: 500 } })
    await expect(handlers['jupiter_swap']!(ARGS.jupiter_swap)).rejects.toThrow('maxSolPerTrade')
    await expect(handlers['solana_swap']!(ARGS.solana_swap)).rejects.toThrow('maxSolPerTrade')
    await expect(handlers['pump_sell']!(ARGS.pump_sell)).rejects.toThrow(`spending 1000 of ${MINT} exceeds its maxTokenAmount 500`)
    noSpyCalled()
  })

  it('enforces the daily SOL budget across different tools', async () => {
    serverWith({ maxSolPerDay: 0.15 })
    await handlers['pump_buy']!(ARGS.pump_buy)
    await expect(handlers['solana_stake']!(ARGS.solana_stake)).rejects.toThrow('over maxSolPerDay 0.15')
    expect(sdk.kitStake).not.toHaveBeenCalled()
  })

  it('applies slippage, token and recipient rules', async () => {
    serverWith({ maxSlippageBps: 300 })
    await expect(handlers['pump_buy']!(ARGS.pump_buy)).rejects.toThrow('slippage 500 bps exceeds maxSlippageBps 300')

    serverWith({ allowedTokens: [OTHER_MINT] })
    await expect(handlers['jupiter_swap']!(ARGS.jupiter_swap)).rejects.toThrow(`token ${MINT} is not in allowedTokens`)

    serverWith({ allowedRecipients: [OTHER_MINT] })
    await expect(handlers['solana_transfer']!(ARGS.solana_transfer)).rejects.toThrow(`recipient ${RECIPIENT} is not in allowedRecipients`)

    serverWith({ allowedTokens: ['0x0000000000000000000000000000000000000001'] })
    await expect(handlers['bnb_transfer']!(ARGS.bnb_transfer)).rejects.toThrow(`token ${BEP20} is not in allowedTokens`)
    noSpyCalled()
  })

  it('checks a copy trade against the token it would actually buy, and reports the verdict on a dry run', async () => {
    serverWith({ allowedTokens: [MINT] })
    await expect(handlers['gmgn_copy_trade']!(ARGS.gmgn_copy_trade)).rejects.toThrow(`token ${OTHER_MINT} is not in allowedTokens`)
    expect(sdk.buy).not.toHaveBeenCalled()

    const dry = await handlers['gmgn_copy_trade']!({ ...ARGS.gmgn_copy_trade, dry_run: true })
    expect(JSON.parse(dry.content[0]!.text).policy).toEqual({
      allowed: false, tool: 'gmgn_copy_trade', reason: `token ${OTHER_MINT} is not in allowedTokens`,
    })
  })

  it('refuses an x402 payment cap above maxPaymentAmount and applies the policy cap when none is given', async () => {
    serverWith({ maxPaymentAmount: '1000000' })
    await expect(handlers['pay']!({ ...ARGS.pay, max_amount: '2000000' })).rejects.toThrow('max_amount 2000000 exceeds maxPaymentAmount 1000000')
    await expect(handlers['call_mcp_tool']!({ ...ARGS.call_mcp_tool, max_amount: '2000000' })).rejects.toThrow('exceeds maxPaymentAmount')
    expect(sdk.pay).not.toHaveBeenCalled()

    sdk.pay.mockResolvedValue(new Response('ok', { status: 200 }))
    await handlers['pay']!(ARGS.pay)
    expect(sdk.pay).toHaveBeenCalledWith(ARGS.pay['url'], expect.objectContaining({ maxAmount: '1000000' }))
  })

  it('refuses to start with an invalid policy instead of running unguarded', () => {
    process.env['AGENTI_POLICY'] = '{"maxSolPerTrade":"lots"}'
    try {
      expect(() => createServer()).toThrow(/AGENTI_POLICY is not a valid policy/)
    } finally {
      delete process.env['AGENTI_POLICY']
    }
  })

  it('runs every tool unchanged when no policy is configured', async () => {
    for (const key of Object.keys(handlers)) delete handlers[key]
    createServer({ policy: null })
    await handlers['pump_buy']!({ ...ARGS.pump_buy, sol_amount: 50 })
    expect(sdk.buy).toHaveBeenCalledOnce()
  })
})
