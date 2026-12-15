import { parseAbi } from 'viem'
import { arbitrum, base, mainnet, polygon } from 'viem/chains'
import type { Address, Chain as ViemChain } from 'viem'
import type { Chain } from '@agenti/core'

export type UniswapChain = Exclude<Chain, 'solana'> & ('ethereum' | 'base' | 'arbitrum' | 'polygon')

export interface Deployment {
  viemChain: ViemChain
  quoterV2: Address
  swapRouter02: Address
  wrappedNative: Address
}

/**
 * From https://developers.uniswap.org/docs/protocols/v3/deployments, read on
 * 2026-12-15.
 */
export const DEPLOYMENTS: Record<UniswapChain, Deployment> = {
  ethereum: {
    viemChain: mainnet,
    quoterV2: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
    swapRouter02: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
    wrappedNative: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
  },
  base: {
    viemChain: base,
    quoterV2: '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a',
    swapRouter02: '0x2626664c2603336E57B271c5C0b26F421741e481',
    wrappedNative: '0x4200000000000000000000000000000000000006',
  },
  arbitrum: {
    viemChain: arbitrum,
    quoterV2: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
    swapRouter02: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
    wrappedNative: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
  },
  polygon: {
    viemChain: polygon,
    quoterV2: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
    swapRouter02: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
    wrappedNative: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270',
  },
}

export const FEE_TIERS = [100, 500, 3000, 10000] as const

/** QuoterV2's functions are not marked view, but they revert all state, so they are only ever called. */
export const QUOTER_ABI = parseAbi([
  'struct QuoteExactOutputSingleParams { address tokenIn; address tokenOut; uint256 amount; uint24 fee; uint160 sqrtPriceLimitX96; }',
  'function quoteExactOutputSingle(QuoteExactOutputSingleParams params) returns (uint256 amountIn, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
  'function quoteExactOutput(bytes path, uint256 amountOut) returns (uint256 amountIn, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)',
])

export const ROUTER_ABI = parseAbi([
  'struct ExactOutputSingleParams { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountOut; uint256 amountInMaximum; uint160 sqrtPriceLimitX96; }',
  'struct ExactOutputParams { bytes path; address recipient; uint256 amountOut; uint256 amountInMaximum; }',
  'function exactOutputSingle(ExactOutputSingleParams params) payable returns (uint256 amountIn)',
  'function exactOutput(ExactOutputParams params) payable returns (uint256 amountIn)',
  'function multicall(uint256 deadline, bytes[] data) payable returns (bytes[])',
  'function unwrapWETH9(uint256 amountMinimum, address recipient) payable',
  'function refundETH() payable',
])

export const WRAPPED_NATIVE_ABI = parseAbi([
  'event Deposit(address indexed dst, uint256 wad)',
  'event Withdrawal(address indexed src, uint256 wad)',
])

/** SwapRouter02 reads address(2) as "this router", which is where tokens wait to be unwrapped. */
export const ROUTER_SELF: Address = '0x0000000000000000000000000000000000000002'
