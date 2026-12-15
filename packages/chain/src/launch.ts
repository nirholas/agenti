import {
  createRollupEnoughCustomFeeTokenAllowance,
  createRollupPrepareCustomFeeTokenApprovalTransactionRequest,
  createRollupPrepareDeploymentParamsConfig,
  createRollupPrepareTransactionRequest,
} from '@arbitrum/chain-sdk'
import { decodeFunctionResult, encodeAbiParameters, formatUnits, isAddress, keccak256, maxUint256, numberToHex } from 'viem'
import type { Address, Chain, Hex, PublicClient } from 'viem'
import { arbitrum, arbitrumSepolia } from 'viem/chains'
import { AGENTI_CHAIN_ID, agentiChainConfig } from './config.js'

/** USDC on the parent chain. It becomes the gas token, so agents hold one asset for payments and fees. */
export type ParentName = 'arbitrum' | 'arbitrum-sepolia'

export const PARENTS: Record<ParentName, { chain: Chain; usdc: Address }> = {
  'arbitrum-sepolia': { chain: arbitrumSepolia, usdc: '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d' },
  arbitrum: { chain: arbitrum, usdc: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831' },
}

export interface LaunchRoles {
  /** Final owner of the rollup contracts. Use a multisig: it can upgrade the chain. */
  owner: Address
  /** Posts transaction batches to the parent chain. Needs ETH there. */
  batchPoster: Address
  /** Posts and defends state assertions. Needs ETH and the stake there. */
  validator: Address
}

const ERC20_ABI = [
  { name: 'symbol', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
  { name: 'decimals', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  { name: 'balanceOf', type: 'function', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
] as const

export function validateRoles(roles: LaunchRoles): void {
  for (const [role, address] of Object.entries(roles)) {
    if (!isAddress(address)) throw new Error(`${role} ${String(address)} is not an address`)
  }
  const distinct = new Set(Object.values(roles).map((a: string) => a.toLowerCase()))
  if (distinct.size !== 3) throw new Error('owner, batchPoster and validator must be three different addresses')
}

/** Builds the RollupCreator parameters. Reads the parent chain, signs and sends nothing. */
export async function prepareLaunch(parent: ParentName, client: PublicClient, roles: LaunchRoles, chainId: number = AGENTI_CHAIN_ID) {
  validateRoles(roles)
  const { chain, usdc } = PARENTS[parent]
  const actual = await client.getChainId()
  if (actual !== chain.id) throw new Error(`RPC is chain ${actual}, expected ${chain.id} (${parent})`)
  const config = createRollupPrepareDeploymentParamsConfig(client, {
    chainId: BigInt(chainId),
    owner: roles.owner,
    chainConfig: agentiChainConfig(roles.owner, chainId),
  })
  return {
    config,
    batchPosters: [roles.batchPoster],
    validators: [roles.validator],
    nativeToken: usdc,
  } as const
}

export interface LaunchCheck {
  name: string
  ok: boolean
  detail: string
}

/** Read-only preflight: what is in place and what the deployer still needs. */
export async function checkLaunch(parent: ParentName, client: PublicClient, roles: LaunchRoles, deployer: Address): Promise<LaunchCheck[]> {
  const params = await prepareLaunch(parent, client, roles)
  const token = { address: params.nativeToken, abi: ERC20_ABI } as const
  const [symbol, decimals, usdcBalance, deployerEth, posterEth, validatorEth, approved] = await Promise.all([
    client.readContract({ ...token, functionName: 'symbol' }),
    client.readContract({ ...token, functionName: 'decimals' }),
    client.readContract({ ...token, functionName: 'balanceOf', args: [deployer] }),
    client.getBalance({ address: deployer }),
    client.getBalance({ address: roles.batchPoster }),
    client.getBalance({ address: roles.validator }),
    createRollupEnoughCustomFeeTokenAllowance({ nativeToken: params.nativeToken, account: deployer, publicClient: client }),
  ])
  const eth = (wei: bigint): string => `${formatUnits(wei, 18)} ETH`
  return [
    { name: 'gas token', ok: symbol === 'USDC' && decimals === 6, detail: `${symbol}, ${decimals} decimals, ${params.nativeToken}` },
    { name: 'deployer ETH', ok: deployerEth > 0n, detail: eth(deployerEth) },
    { name: 'deployer USDC (retryable fees)', ok: usdcBalance > 0n, detail: `${formatUnits(usdcBalance, 6)} USDC` },
    { name: 'USDC approved to RollupCreator', ok: approved, detail: approved ? 'yes' : 'no' },
    { name: 'batch poster ETH', ok: posterEth > 0n, detail: eth(posterEth) },
    { name: 'validator ETH', ok: validatorEth > 0n, detail: eth(validatorEth) },
  ]
}

/** Unsigned USDC approval the deployer must send before createRollup. */
export async function buildApprovalTransaction(parent: ParentName, client: PublicClient, deployer: Address) {
  return createRollupPrepareCustomFeeTokenApprovalTransactionRequest({
    nativeToken: PARENTS[parent].usdc, account: deployer, publicClient: client,
  })
}

/** Unsigned createRollup transaction. The node estimates gas, so this throws if the launch would revert. */
export async function buildLaunchTransaction(parent: ParentName, client: PublicClient, roles: LaunchRoles, deployer: Address) {
  const params = await prepareLaunch(parent, client, roles)
  return createRollupPrepareTransactionRequest({
    params: { ...params, batchPosters: [...params.batchPosters], validators: [...params.validators] },
    account: deployer, publicClient: client,
  })
}

// Circle's FiatToken keeps balances in the mapping at storage slot 9 and allowances in the one at slot 10.
const mappingSlot = (key: Address, slot: Hex | bigint): Hex =>
  typeof slot === 'bigint'
    ? keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [key, slot]))
    : keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }], [key, slot]))

/**
 * Runs createRollup on the real parent chain as a read-only eth_call, pretending the deployer already holds
 * the ETH, USDC and approval it needs. Nothing is signed or sent. Throws with the revert when the launch
 * would fail; returns the address the rollup would get and the gas it would use.
 */
export async function simulateLaunch(
  parent: ParentName, client: PublicClient, roles: LaunchRoles, deployer: Address,
): Promise<{ rollup: Address; gas: bigint; rollupCreator: Address }> {
  const params = await prepareLaunch(parent, client, roles)
  const request = await createRollupPrepareTransactionRequest({
    params: { ...params, batchPosters: [...params.batchPosters], validators: [...params.validators] },
    account: deployer, publicClient: client,
    // A fixed limit skips the SDK's own estimate, which needs the real balances.
    gasOverrides: { gasLimit: { base: 1n } },
  })
  if (!request.to || !request.data) throw new Error('The chain SDK returned an incomplete transaction')
  const plenty = numberToHex(10n ** 12n, { size: 32 })
  const overrides = {
    [deployer]: { balance: numberToHex(10n ** 21n) },
    [params.nativeToken]: {
      stateDiff: {
        [mappingSlot(deployer, 9n)]: plenty,
        [mappingSlot(request.to, mappingSlot(deployer, 10n))]: numberToHex(maxUint256, { size: 32 }),
      },
    },
  }
  const call = { from: deployer, to: request.to, data: request.data, value: numberToHex(request.value ?? 0n) }
  const rpc = client.request as unknown as (args: { method: string; params: unknown[] }) => Promise<Hex>
  const [result, gas] = await Promise.all([
    rpc({ method: 'eth_call', params: [call, 'latest', overrides] }),
    rpc({ method: 'eth_estimateGas', params: [call, 'latest', overrides] }),
  ])
  const rollup = decodeFunctionResult({
    abi: [{ name: 'createRollup', type: 'function', stateMutability: 'payable', inputs: [], outputs: [{ type: 'address' }] }] as const,
    functionName: 'createRollup', data: result,
  })
  return { rollup, gas: BigInt(gas), rollupCreator: request.to }
}
