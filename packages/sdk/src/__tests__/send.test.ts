import { describe, expect, it } from 'vitest'
import { encodeAbiParameters, encodeEventTopics, parseAbi } from 'viem'
import { findToken, generateWallet } from '@agenti/core'
import { prepareSend, transferredInLogs } from '../send.js'
import { sendGasless } from '../gasless.js'
import { gasSponsoringExtensions, transferMethodExtra } from '../x402/transfer-method.js'

const abi = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)'])
const A = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const B = '0x1111111111111111111111111111111111111111'
const USDC = findToken('base', 'USDC')!.address

describe('prepareSend', () => {
  it('converts to atomic units with the chain decimals', async () => {
    expect((await prepareSend({ to: A, amount: '1.5' })).raw).toBe(1_500_000n)
    expect((await prepareSend({ to: A, amount: '1.5', token: 'USDT', chain: 'bsc' })).raw).toBe(1_500_000_000_000_000_000n)
    expect(await prepareSend({ to: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', amount: '1', token: 'SOL' })).toMatchObject({ raw: 1_000_000_000n, chain: { key: 'solana' } })
  })

  it.each([
    [{ to: A, amount: '11', maxAmount: '10' }, /over the 10 limit/],
    [{ to: A, amount: '0' }, /more than zero/],
    [{ to: A, amount: '-1' }, /Invalid amount/],
    [{ to: A, amount: '0.0000001' }, /decimal places/],
    [{ to: '0x0000000000000000000000000000000000000000', amount: '1' }, /zero address/],
    [{ to: USDC, amount: '1' }, /its own contract/],
    [{ to: A, amount: '1', token: 'USDT', chain: 'base' as const }, /not a known token on base/],
    [{ to: 'https://example.com', amount: '1' }, /is a URL/],
  ])('refuses %j', async (params, error) => {
    await expect(prepareSend(params)).rejects.toThrow(error)
  })
})

describe('transferredInLogs', () => {
  const log = (address: string, from: string, to: string, value: bigint) => ({
    address,
    topics: encodeEventTopics({ abi, eventName: 'Transfer', args: { from: from as `0x${string}`, to: to as `0x${string}` } }) as `0x${string}`[],
    data: encodeAbiParameters([{ type: 'uint256' }], [value]),
  })
  it('counts only this token, sender and recipient', () => {
    const logs = [log(USDC, A, B, 5n), log(USDC, A, B, 2n), log(USDC, B, A, 100n), log(B, A, B, 100n)]
    expect(transferredInLogs(logs, USDC, A, B)).toBe(7n)
  })
})

describe('gasless transfers', () => {
  it('uses EIP-3009 where the token has it and Permit2 elsewhere', () => {
    expect(transferMethodExtra(findToken('base', 'USDC')!)).toEqual({ name: 'USD Coin', version: '2' })
    expect(transferMethodExtra(findToken('arbitrum', 'USDT')!)).toEqual({ name: 'USD₮0', version: '1' })
    expect(transferMethodExtra(findToken('ethereum', 'USDT')!)).toEqual({ assetTransferMethod: 'permit2' })
    expect(transferMethodExtra(findToken('avalanche', 'USDT')!)).toEqual({ assetTransferMethod: 'permit2', name: 'TetherToken', version: '1' })
  })

  it('declares only the sponsoring a facilitator offers and the token can use', () => {
    const both = ['eip2612GasSponsoring', 'erc20ApprovalGasSponsoring']
    expect(Object.keys(gasSponsoringExtensions(findToken('ethereum', 'USDT')!, both))).toEqual(['erc20ApprovalGasSponsoring'])
    expect(Object.keys(gasSponsoringExtensions(findToken('avalanche', 'USDT')!, both))).toEqual(both)
    expect(gasSponsoringExtensions(findToken('ethereum', 'USDT')!, ['eip2612GasSponsoring'])).toEqual({})
    expect(gasSponsoringExtensions(findToken('base', 'USDC')!, both)).toEqual({})
  })

  it('refuses native coins, which cannot move without gas', async () => {
    await expect(sendGasless(generateWallet(), { to: A, amount: '1', token: 'native', chain: 'base', facilitatorUrl: 'http://127.0.0.1:1' })).rejects.toThrow(/cannot be sent without gas/)
  })
})
