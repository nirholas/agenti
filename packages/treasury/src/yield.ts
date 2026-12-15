/**
 * Hold idle dollars in Sperax USDs on Arbitrum. USDs raises balances itself
 * when the protocol pays out, so there is nothing to claim. Payouts are not
 * promised: they can be zero, and USDs carries smart contract and peg risk.
 *
 * Contract calls follow github.com/Sperax/USDs-v2 (MIT). The vault address is
 * read from the token, and both were checked on Arbitrum on 2026-12-15.
 */
import { erc20Abi, parseAbi, parseAbiItem, type Account, type Address, type Chain, type Hex, type PublicClient, type Transport, type WalletClient } from 'viem'

export const USDS_ADDRESS: Address = '0xD74f5255D557944cf7Dd0E45FF521520002D5748'
const ARBITRUM_ID = 42161

const usdsAbi = parseAbi([
  'function vault() view returns (address)',
  'function paused() view returns (bool)',
  'function balanceOf(address) view returns (uint256)',
  'function rebasingCreditsPerToken() view returns (uint256)',
  'function nonRebasingCreditsPerToken(address) view returns (uint256)',
  'function rebaseState(address) view returns (uint8)',
  'function rebaseOptIn()',
  'function rebaseOptOut()',
])
const vaultAbi = parseAbi([
  'function mint(address collateral, uint256 collateralAmt, uint256 minUSDSAmt, uint256 deadline)',
  'function redeem(address collateral, uint256 usdsAmt, uint256 minCollAmt, uint256 deadline)',
  'function mintView(address collateral, uint256 collateralAmt) view returns (uint256 usds, uint256 fee)',
  'function redeemView(address collateral, uint256 usdsAmt) view returns (uint256 collateral, uint256 burned, uint256 fee, uint256 vaultAmt, uint256 strategyAmt)',
])
const transferEvent = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)')

export interface YieldPosition {
  account: Address
  /** USDs in atomic units (18 decimals). */
  balance: bigint
  /** True when the balance grows with payouts. */
  earning: boolean
  paused: boolean
  blockNumber: bigint
}

export interface SwapOptions {
  collateral: Address
  /** Most you accept to lose against the vault's own quote, in basis points. Default 50 (0.5%), at most 500. */
  maxSlippageBps?: number
  /** Refuse when the vault's quoted fee is above this, in basis points. Default 100. */
  maxFeeBps?: number
}

type Wallet = WalletClient<Transport, Chain, Account>

export class UsdsTreasury {
  constructor(private readonly publicClient: PublicClient, private readonly wallet?: Wallet) {}

  async position(account: Address): Promise<YieldPosition> {
    await this.assertArbitrum()
    const blockNumber = await this.publicClient.getBlockNumber()
    const read = { address: USDS_ADDRESS, abi: usdsAbi, blockNumber } as const
    const [balance, fixedCredits, state, paused, code] = await Promise.all([
      this.publicClient.readContract({ ...read, functionName: 'balanceOf', args: [account] }),
      this.publicClient.readContract({ ...read, functionName: 'nonRebasingCreditsPerToken', args: [account] }),
      this.publicClient.readContract({ ...read, functionName: 'rebaseState', args: [account] }),
      this.publicClient.readContract({ ...read, functionName: 'paused' }),
      this.publicClient.getCode({ address: account, blockNumber }),
    ])
    // Contracts, which include Safes and EIP-7702 accounts, earn nothing until they opt in (state 2).
    const isContract = code !== undefined && code !== '0x'
    return { account, balance, earning: fixedCredits === 0n && !(isContract && state === 0), paused, blockNumber }
  }

  /** Turn payouts on for the connected wallet. Does nothing when they are already on. */
  async optIn(): Promise<Hex | null> {
    const wallet = this.signer()
    if ((await this.position(wallet.account.address)).earning) return null
    const { request } = await this.publicClient.simulateContract({ address: USDS_ADDRESS, abi: usdsAbi, functionName: 'rebaseOptIn', account: wallet.account })
    return this.confirm(await wallet.writeContract({ ...request, chain: wallet.chain }))
  }

  async quoteMint(collateral: Address, amount: bigint): Promise<{ usds: bigint; fee: bigint }> {
    await this.assertArbitrum()
    const [usds, fee] = await this.publicClient.readContract({ address: await this.vault(), abi: vaultAbi, functionName: 'mintView', args: [collateral, amount] })
    if (usds === 0n) throw new Error('The vault does not accept this deposit now: minting is off for this token, or its price is below the allowed peg')
    return { usds, fee }
  }

  async quoteRedeem(collateral: Address, usdsAmount: bigint): Promise<{ collateral: bigint; fee: bigint }> {
    await this.assertArbitrum()
    const [out, , fee] = await this.publicClient.readContract({ address: await this.vault(), abi: vaultAbi, functionName: 'redeemView', args: [collateral, usdsAmount] })
    return { collateral: out, fee }
  }

  /** Deposit a stablecoin and receive USDs. Approves exactly this amount, and returns what really arrived. */
  async deposit(amount: bigint, options: SwapOptions): Promise<{ txHash: Hex; received: bigint }> {
    const wallet = this.signer()
    const quote = await this.quoteMint(options.collateral, amount)
    checkFee(quote.fee, quote.usds + quote.fee, options.maxFeeBps)
    const minimum = withSlippage(quote.usds, options.maxSlippageBps)
    const vault = await this.vault()
    const account = wallet.account

    await this.allow(options.collateral, vault, amount)
    return this.withReceived(USDS_ADDRESS, account.address, async () => {
      const { request } = await this.publicClient.simulateContract({ address: vault, abi: vaultAbi, functionName: 'mint', args: [options.collateral, amount, minimum, deadline()], account })
      return wallet.writeContract({ ...request, chain: wallet.chain })
    })
  }

  /** Give back USDs for a stablecoin. Approves exactly this amount, and returns what really arrived. */
  async withdraw(usdsAmount: bigint, options: SwapOptions): Promise<{ txHash: Hex; received: bigint }> {
    const wallet = this.signer()
    const quote = await this.quoteRedeem(options.collateral, usdsAmount)
    checkFee(quote.fee, usdsAmount, options.maxFeeBps)
    const minimum = withSlippage(quote.collateral, options.maxSlippageBps)
    const vault = await this.vault()
    const account = wallet.account
    await this.allow(USDS_ADDRESS, vault, usdsAmount)
    return this.withReceived(options.collateral, account.address, async () => {
      const { request } = await this.publicClient.simulateContract({ address: vault, abi: vaultAbi, functionName: 'redeem', args: [options.collateral, usdsAmount, minimum, deadline()], account })
      return wallet.writeContract({ ...request, chain: wallet.chain })
    })
  }

  /**
   * What an account really earned between two blocks: the change in balance
   * that deposits and withdrawals do not explain. Needs an RPC with history
   * for both blocks. Past payouts say nothing about future ones.
   */
  async realizedYield(account: Address, fromBlock: bigint, toBlock: bigint): Promise<{ earned: bigint; startBalance: bigint; endBalance: bigint; received: bigint; sent: bigint; from: Date; to: Date }> {
    if (fromBlock >= toBlock) throw new Error('fromBlock must be before toBlock')
    await this.assertArbitrum()
    const balanceAt = (blockNumber: bigint) => this.publicClient.readContract({ address: USDS_ADDRESS, abi: usdsAbi, functionName: 'balanceOf', args: [account], blockNumber })
    const range = { address: USDS_ADDRESS, event: transferEvent, fromBlock: fromBlock + 1n, toBlock } as const
    const [startBalance, endBalance, incoming, outgoing, first, last] = await Promise.all([
      balanceAt(fromBlock),
      balanceAt(toBlock),
      this.publicClient.getLogs({ ...range, args: { to: account } }),
      this.publicClient.getLogs({ ...range, args: { from: account } }),
      this.publicClient.getBlock({ blockNumber: fromBlock }),
      this.publicClient.getBlock({ blockNumber: toBlock }),
    ])
    const total = (logs: typeof incoming): bigint => logs.reduce((sum, log) => sum + (log.args.value ?? 0n), 0n)
    const received = total(incoming)
    const sent = total(outgoing)
    return {
      earned: endBalance - startBalance - received + sent,
      startBalance, endBalance, received, sent,
      from: new Date(Number(first.timestamp) * 1000),
      to: new Date(Number(last.timestamp) * 1000),
    }
  }

  private vault(): Promise<Address> {
    return this.publicClient.readContract({ address: USDS_ADDRESS, abi: usdsAbi, functionName: 'vault' })
  }

  private signer(): Wallet {
    if (!this.wallet) throw new Error('This needs a wallet client on Arbitrum')
    if (this.wallet.chain.id !== ARBITRUM_ID) throw new Error('USDs lives on Arbitrum One: connect the wallet to chain 42161')
    return this.wallet
  }

  private async assertArbitrum(): Promise<void> {
    const id = await this.publicClient.getChainId()
    if (id !== ARBITRUM_ID) throw new Error(`USDs lives on Arbitrum One (42161), but the RPC is chain ${id}`)
  }

  private async allow(token: Address, spender: Address, amount: bigint): Promise<void> {
    const owner = this.signer().account.address
    const allowance = await this.publicClient.readContract({ address: token, abi: erc20Abi, functionName: 'allowance', args: [owner, spender] })
    if (allowance >= amount) return
    if (allowance > 0n) await this.approve(token, spender, 0n) // some tokens need a reset first
    await this.approve(token, spender, amount)
  }

  private async approve(token: Address, spender: Address, amount: bigint): Promise<void> {
    const wallet = this.signer()
    // No simulated return value: some tokens, such as USDT, return nothing from approve.
    await this.confirm(await wallet.writeContract({ address: token, abi: parseAbi(['function approve(address, uint256)']), functionName: 'approve', args: [spender, amount], chain: wallet.chain, account: wallet.account }))
  }

  private async confirm(txHash: Hex): Promise<Hex> {
    const receipt = await this.publicClient.waitForTransactionReceipt({ hash: txHash })
    if (receipt.status !== 'success') throw new Error(`Transaction ${txHash} failed`)
    return txHash
  }

  /** Sum the token's transfers to the account in the transaction itself, so other activity cannot distort it. */
  private async withReceived(token: Address, account: Address, send: () => Promise<Hex>): Promise<{ txHash: Hex; received: bigint }> {
    const txHash = await this.confirm(await send())
    const { blockNumber } = await this.publicClient.getTransactionReceipt({ hash: txHash })
    const logs = await this.publicClient.getLogs({ address: token, event: transferEvent, args: { to: account }, fromBlock: blockNumber, toBlock: blockNumber })
    return { txHash, received: logs.filter((l) => l.transactionHash === txHash).reduce((sum, l) => sum + (l.args.value ?? 0n), 0n) }
  }
}

function deadline(): bigint {
  return BigInt(Math.floor(Date.now() / 1000) + 600)
}

export function withSlippage(quote: bigint, bps = 50): bigint {
  if (!Number.isInteger(bps) || bps < 0 || bps > 500) throw new Error('maxSlippageBps must be a whole number from 0 to 500')
  return (quote * BigInt(10_000 - bps)) / 10_000n
}

function checkFee(fee: bigint, gross: bigint, maxBps = 100): void {
  if (fee * 10_000n > gross * BigInt(maxBps)) throw new Error(`The vault charges more than ${maxBps} basis points right now`)
}
