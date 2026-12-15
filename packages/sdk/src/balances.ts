/**
 * Balances across every chain in the registry, in one call.
 *
 * Each EVM chain is read with a single multicall. A chain that cannot be read
 * is listed under `errors`. It is never reported as a zero balance, because an
 * agent that reads an outage as "no money" makes the wrong decision.
 */
import { createPublicClient, http, parseAbi } from 'viem'
import { Connection, PublicKey } from '@solana/web3.js'
import { fromAtomic, getChainInfo, listChains, rpcUrlFor } from '@agenti/core'
import type { Balance, Chain, ChainInfo, EvmChainInfo, SolanaChainInfo } from '@agenti/core'

const ABI = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function getEthBalance(address) view returns (uint256)',
])

export interface ChainBalance extends Balance {
  /** Atomic units. */
  raw: bigint
  decimals: number
  /** Contract address, SPL mint, or 'native'. */
  address: string
}

export interface BalanceReport {
  balances: ChainBalance[]
  /** Chains that could not be read. Their balances are unknown, not zero. */
  errors: Array<{ chain: Chain; error: string }>
  /**
   * Sum per symbol over the chains that answered, e.g. `{ USDC: '12.5' }`.
   * Check `errors` before treating it as a full total.
   */
  totals: Record<string, string>
}

export interface GetAllBalancesOptions {
  evmAddress?: string
  solanaAddress?: string
  /** Default: every mainnet in the registry. */
  chains?: Chain[]
  /** Keep only these symbols, e.g. ['USDC', 'USDT']. */
  tokens?: string[]
  /** Include zero balances. Default false. */
  includeZero?: boolean
  rpcUrls?: Partial<Record<string, string>>
  /** Per chain. Default 10 seconds. */
  timeoutMs?: number
}

async function readEvm(chain: EvmChainInfo, address: `0x${string}`, options: GetAllBalancesOptions): Promise<ChainBalance[]> {
  const client = createPublicClient({
    chain: chain.viemChain,
    transport: http(rpcUrlFor(chain, options.rpcUrls), { timeout: options.timeoutMs ?? 10_000, retryCount: 1 }),
  })
  const assets = [chain.native, ...chain.tokens]
  const multicall = chain.viemChain.contracts?.multicall3?.address
  let amounts: bigint[]
  if (multicall) {
    amounts = (await client.multicall({
      allowFailure: false,
      contracts: assets.map((asset) =>
        asset === chain.native
          ? { address: multicall, abi: ABI, functionName: 'getEthBalance' as const, args: [address] as const }
          : { address: asset.address as `0x${string}`, abi: ABI, functionName: 'balanceOf' as const, args: [address] as const },
      ),
    })) as bigint[]
  } else {
    amounts = await Promise.all(
      assets.map((asset) =>
        asset === chain.native
          ? client.getBalance({ address })
          : client.readContract({ address: asset.address as `0x${string}`, abi: ABI, functionName: 'balanceOf', args: [address] }),
      ),
    )
  }
  return assets.map((asset, i) => toBalance(chain, asset, amounts[i]!))
}

async function readSolana(chain: SolanaChainInfo, address: string, options: GetAllBalancesOptions): Promise<ChainBalance[]> {
  const connection = new Connection(rpcUrlFor(chain, options.rpcUrls), {
    commitment: 'confirmed',
    disableRetryOnRateLimit: true,
    fetch: (url, init) => fetch(url as string, { ...(init as RequestInit), signal: AbortSignal.timeout(options.timeoutMs ?? 10_000) }) as never,
  })
  const owner = new PublicKey(address)
  const [lamports, ...tokens] = await Promise.all([
    connection.getBalance(owner),
    ...chain.tokens.map(async (token) => {
      const { value } = await connection.getParsedTokenAccountsByOwner(owner, { mint: new PublicKey(token.address) })
      return value.reduce(
        (sum, { account }) => sum + BigInt((account.data.parsed as { info: { tokenAmount: { amount: string } } }).info.tokenAmount.amount),
        0n,
      )
    }),
  ])
  return [toBalance(chain, chain.native, BigInt(lamports as number)), ...chain.tokens.map((token, i) => toBalance(chain, token, tokens[i] as bigint))]
}

function toBalance(chain: ChainInfo, asset: ChainInfo['native'], raw: bigint): ChainBalance {
  return { token: asset.symbol, amount: fromAtomic(raw, asset.decimals), raw, decimals: asset.decimals, address: asset.address, chain: chain.key }
}

export async function getAllBalances(options: GetAllBalancesOptions): Promise<BalanceReport> {
  if (!options.evmAddress && !options.solanaAddress) throw new Error('getAllBalances needs evmAddress, solanaAddress or both')
  const chains = (options.chains ? options.chains.map((key) => getChainInfo(key)) : listChains({ testnets: false })).filter((chain) =>
    chain.kind === 'evm' ? options.evmAddress : options.solanaAddress,
  )
  const wanted = options.tokens?.map((token) => token.toUpperCase())
  const report: BalanceReport = { balances: [], errors: [], totals: {} }

  const settled = await Promise.allSettled(
    chains.map((chain) =>
      chain.kind === 'evm'
        ? readEvm(chain, options.evmAddress as `0x${string}`, options)
        : readSolana(chain, options.solanaAddress!, options),
    ),
  )
  const sums = new Map<string, { raw: bigint; decimals: number }>()
  settled.forEach((result, i) => {
    if (result.status === 'rejected') {
      const reason: unknown = result.reason
      const text = (reason as { shortMessage?: string }).shortMessage ?? (reason instanceof Error ? reason.message : String(reason))
      report.errors.push({ chain: chains[i]!.key, error: text })
      return
    }
    for (const balance of result.value) {
      if (wanted && !wanted.includes(balance.token.toUpperCase())) continue
      // The same symbol can have different decimals per chain (BSC uses 18).
      const sum = sums.get(balance.token) ?? { raw: 0n, decimals: balance.decimals }
      const decimals = Math.max(sum.decimals, balance.decimals)
      sums.set(balance.token, {
        raw: sum.raw * 10n ** BigInt(decimals - sum.decimals) + balance.raw * 10n ** BigInt(decimals - balance.decimals),
        decimals,
      })
      if (balance.raw > 0n || options.includeZero) report.balances.push(balance)
    }
  })
  for (const [symbol, { raw, decimals }] of sums) if (raw > 0n || options.includeZero) report.totals[symbol] = fromAtomic(raw, decimals)
  return report
}
