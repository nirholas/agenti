/**
 * On-chain checks, skipped unless TREASURY_FORK_RPC points at a local anvil
 * fork of Arbitrum:
 *   anvil --fork-url https://arb1.arbitrum.io/rpc --port 18742
 *   TREASURY_FORK_RPC=http://127.0.0.1:18742 pnpm test fork
 */
import { createPublicClient, createTestClient, createWalletClient, encodeAbiParameters, erc20Abi, http, keccak256, pad, parseAbi, parseEther, toHex, zeroAddress, type Address } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { arbitrum } from 'viem/chains'
import { beforeAll, describe, expect, it } from 'vitest'
import { anchorRoot, AuditLog, SafeTreasury, UsdsTreasury, USDS_ADDRESS, verifyAnchor } from '../index.js'

const rpc = process.env['TREASURY_FORK_RPC']
const USDC: Address = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831'

describe.skipIf(!rpc)('on an Arbitrum fork', { timeout: 180_000 }, () => {
  const transport = http(rpc)
  const publicClient = createPublicClient({ chain: arbitrum, transport })
  const test = createTestClient({ chain: arbitrum, mode: 'anvil', transport })
  const keys = [generatePrivateKey(), generatePrivateKey(), generatePrivateKey()] as const
  const [a, b, c] = keys.map((k) => privateKeyToAccount(k)) as [ReturnType<typeof privateKeyToAccount>, ReturnType<typeof privateKeyToAccount>, ReturnType<typeof privateKeyToAccount>]
  const wallet = createWalletClient({ account: a, chain: arbitrum, transport })

  beforeAll(async () => {
    // Writes state, so make sure this really is an Arbitrum fork before touching it.
    if ((await publicClient.getChainId()) !== arbitrum.id || !(await publicClient.getCode({ address: USDC }))) throw new Error(`${rpc} is not an Arbitrum fork`)
    for (const account of [a, b, c]) await test.setBalance({ address: account.address, value: parseEther('1') })
    // USDC keeps balances in the mapping at storage slot 9.
    const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [a.address, 9n]))
    await test.setStorageAt({ address: USDC, index: slot, value: pad(toHex(1_000_000_000n)) })
    expect(await publicClient.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [a.address] })).toBe(1_000_000_000n)
  })

  it('mints and redeems USDs and measures zero yield without a payout', async () => {
    const usds = new UsdsTreasury(publicClient, wallet)
    const start = await publicClient.getBlockNumber()
    const { received } = await usds.deposit(100_000_000n, { collateral: USDC })
    const position = await usds.position(a.address)
    expect(position.earning).toBe(true)
    expect(received).toBeGreaterThan(99n * 10n ** 18n)
    expect(position.balance - received).toBeLessThanOrEqual(1n)
    expect(await usds.optIn()).toBeNull()
    const half = received / 2n
    const out = await usds.withdraw(half, { collateral: USDC })
    expect(out.received).toBeGreaterThan(49_000_000n)
    const end = await publicClient.getBlockNumber()
    const result = await usds.realizedYield(a.address, start, end)
    expect(result.received).toBe(received)
    expect(result.sent).toBe(half)
    expect(result.earned >= -2n && result.earned <= 2n).toBe(true)
  })

  it('measures a real payout, and contracts earn only after opting in', async () => {
    const usds = new UsdsTreasury(publicClient, wallet)
    const { received } = await usds.deposit(200_000_000n, { collateral: USDC })
    const vault = await publicClient.readContract({ address: USDS_ADDRESS, abi: parseAbi(['function vault() view returns (address)']), functionName: 'vault' })
    const payout = received / 2n
    await publicClient.waitForTransactionReceipt({ hash: await wallet.writeContract({ address: USDS_ADDRESS, abi: erc20Abi, functionName: 'transfer', args: [vault, payout] }) })
    const start = await publicClient.getBlockNumber()
    await test.impersonateAccount({ address: vault })
    await test.setBalance({ address: vault, value: parseEther('1') })
    const asVault = createWalletClient({ account: vault, chain: arbitrum, transport })
    const rebase = await publicClient.waitForTransactionReceipt({ hash: await asVault.writeContract({ address: USDS_ADDRESS, abi: parseAbi(['function rebase(uint256)']), functionName: 'rebase', args: [payout] }) })
    expect(rebase.status).toBe('success')
    const result = await usds.realizedYield(a.address, start, rebase.blockNumber)
    expect(result.earned).toBeGreaterThan(0n)
    expect(result.earned).toBe(result.endBalance - result.startBalance)
  })

  it('runs a 2-of-3 Safe with a 3-approval tier', async () => {
    const { safe } = await SafeTreasury.deploy({ rpcUrl: rpc!, deployerKey: keys[0], owners: [a.address, b.address, c.address], threshold: 2, saltNonce: Date.now().toString() })
    await publicClient.waitForTransactionReceipt({ hash: await wallet.writeContract({ address: USDC, abi: erc20Abi, functionName: 'transfer', args: [safe, 50_000_000n] }) })
    const open = (ownerKey: `0x${string}`) =>
      new SafeTreasury({ safe, rpcUrl: rpc!, ownerKey, tiers: [{ fromUsd: '20', approvals: 3 }], valueInMicros: (t) => (t.token === USDC ? t.amount : 0n) })
    const [one, two, three] = keys.map(open) as [SafeTreasury, SafeTreasury, SafeTreasury]
    expect((await one.info()).threshold).toBe(2)
    const to = privateKeyToAccount(generatePrivateKey()).address
    const balance = () => publicClient.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [to] })

    let small = await one.propose([{ token: USDC, to, amount: 10_000_000n }])
    await expect(one.execute(small)).rejects.toThrow(/1 of 2/)
    await expect(two.approve({ ...small, transfers: [{ ...small.transfers[0]!, amount: '50000000' }] })).rejects.toThrow(/does not match/)
    const outsider = open(generatePrivateKey())
    await expect(outsider.approve(small)).rejects.toThrow(/not an owner/)
    await expect(one.execute({ ...small, signatures: [...small.signatures, { ...small.signatures[0]!, signer: b.address }] })).rejects.toThrow(/1 of 2/)
    small = await two.approve(small)
    await one.execute(small)
    expect(await balance()).toBe(10_000_000n)
    await expect(one.execute(small)).rejects.toThrow(/nonce/)

    let large = await two.approve(await one.propose([{ token: USDC, to, amount: 20_000_000n }]))
    await expect(one.execute(large)).rejects.toThrow(/2 of 3/)
    large = await three.approve(JSON.parse(JSON.stringify(large)) as typeof large)
    await three.execute(large)
    expect(await balance()).toBe(30_000_000n)

    await test.setBalance({ address: safe, value: parseEther('0.5') })
    const native = await two.approve(await one.propose([{ token: zeroAddress, to, amount: parseEther('0.1') }]))
    await one.execute(native)
    expect(await publicClient.getBalance({ address: to })).toBe(parseEther('0.1'))
    expect((await new UsdsTreasury(publicClient).position(safe)).earning).toBe(false)
  })

  it('anchors an audit root and checks it later', async () => {
    const log = new AuditLog()
    log.append('payment.sent', { amount: '1' })
    log.append('payment.sent', { amount: '2' })
    const anchor = await anchorRoot(log, wallet, publicClient)
    log.append('payment.sent', { amount: '3' })
    expect(await verifyAnchor(log, anchor, publicClient)).toBe(true)
    expect(await verifyAnchor(log, { ...anchor, anchoredBy: b.address }, publicClient)).toBe(false)
    const other = new AuditLog()
    other.append('payment.sent', { amount: '1' })
    other.append('payment.sent', { amount: '9' })
    expect(await verifyAnchor(other, anchor, publicClient)).toBe(false)
    expect(USDS_ADDRESS).toMatch(/^0x/)
  })
})
