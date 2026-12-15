import { concatHex, getCreate2Address, keccak256 } from 'viem'
import type { Account, Address, Chain, Hex, PublicClient, Transport, WalletClient } from 'viem'
import { CANONICAL_CONTRACTS } from './canonical-contracts.js'
import type { CanonicalContract } from './canonical-contracts.js'

/** Arachnid's deterministic deployment proxy, at the same address on every chain. */
export const CREATE2_FACTORY: Address = '0x4e59b44847b379578588920cA78FbF26c0B4956C'
const FACTORY_CODE_HASH: Hex = '0x2fa86add0aed31f33a762c9d88e807c475bd51d0f52bd0955754b2608f7e4989'

// The proxy's published, pre-signed deployment (github.com/Arachnid/deterministic-deployment-proxy).
// Its signer is a one-time address that only ever needs 0.01 ETH.
export const FACTORY_SIGNER: Address = '0x3fAB184622Dc19b6109349B94811493BF2a45362'
const FACTORY_COST = 10_000_000_000_000_000n
export const FACTORY_RAW_TX: Hex =
  '0xf8a58085174876e800830186a08080b853604580600e600039806000f350fe7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf31ba02222222222222222222222222222222222222222222222222222222222222222a02222222222222222222222222222222222222222222222222222222222222222'

export type ChainReader = PublicClient<Transport, Chain | undefined>
export type ChainWriter = WalletClient<Transport, Chain, Account>

export interface DeployedContract {
  name: string
  address: Address
  /** False when the contract was already there. */
  deployed: boolean
  transaction?: Hex
}

export function create2Address(contract: Pick<CanonicalContract, 'salt' | 'initCode'>): Address {
  return getCreate2Address({ from: CREATE2_FACTORY, salt: contract.salt, bytecode: contract.initCode })
}

async function hasCode(client: ChainReader, address: Address): Promise<boolean> {
  const code = await client.getBytecode({ address })
  return code !== undefined && code !== '0x'
}

async function confirmed(client: ChainReader, hash: Hex, what: string): Promise<Hex> {
  const receipt = await client.waitForTransactionReceipt({ hash })
  if (receipt.status !== 'success') throw new Error(`${what} reverted in ${hash}`)
  return hash
}

async function ensureFactory(reader: ChainReader, writer: ChainWriter): Promise<void> {
  if (!(await hasCode(reader, CREATE2_FACTORY))) {
    const balance = await reader.getBalance({ address: FACTORY_SIGNER })
    if (balance < FACTORY_COST) {
      const hash = await writer.sendTransaction({ to: FACTORY_SIGNER, value: FACTORY_COST - balance })
      await confirmed(reader, hash, 'Funding the CREATE2 factory signer')
    }
    await confirmed(reader, await reader.sendRawTransaction({ serializedTransaction: FACTORY_RAW_TX }), 'CREATE2 factory deployment')
  }
  const code = await reader.getBytecode({ address: CREATE2_FACTORY })
  if (!code || keccak256(code) !== FACTORY_CODE_HASH) {
    throw new Error(`${CREATE2_FACTORY} does not hold the deterministic deployment proxy on this chain`)
  }
}

const ARB_OWNER: Address = '0x0000000000000000000000000000000000000070'
const ARB_OWNER_ABI = [
  { name: 'setL1PricePerUnit', type: 'function', stateMutability: 'nonpayable', inputs: [{ name: 'pricePerUnit', type: 'uint256' }], outputs: [] },
] as const

/**
 * Sets the parent-chain data price to zero. `owner` must be the chain owner.
 *
 * Run it before deployCanonicalContracts on a new chain: Nitro charges data as extra gas, which takes the
 * CREATE2 factory's pre-signed 100,000 gas transaction over its limit ("intrinsic gas too low"). An AnyTrust
 * chain posts certificates rather than data, so ArbOS raises the price again only as far as posting costs need.
 */
export async function zeroDataPrice(reader: ChainReader, owner: ChainWriter): Promise<Hex> {
  const hash = await owner.writeContract({ address: ARB_OWNER, abi: ARB_OWNER_ABI, functionName: 'setL1PricePerUnit', args: [0n] })
  return confirmed(reader, hash, 'setL1PricePerUnit')
}

/**
 * Puts Permit2 and the x402 contracts at their canonical addresses, so an unmodified x402 client,
 * server or facilitator works on the chain. Safe to run again: contracts already in place are skipped.
 */
export async function deployCanonicalContracts(reader: ChainReader, writer: ChainWriter): Promise<DeployedContract[]> {
  await ensureFactory(reader, writer)
  const results: DeployedContract[] = []
  for (const contract of CANONICAL_CONTRACTS) {
    const { name, address } = contract
    if (create2Address(contract) !== address) throw new Error(`${name}: init code does not produce ${address}`)
    if (await hasCode(reader, address)) {
      results.push({ name, address, deployed: false })
      continue
    }
    const hash = await writer.sendTransaction({ to: CREATE2_FACTORY, data: concatHex([contract.salt, contract.initCode]) })
    await confirmed(reader, hash, `${name} deployment`)
    if (!(await hasCode(reader, address))) throw new Error(`${name}: no code at ${address} after ${hash}`)
    results.push({ name, address, deployed: true, transaction: hash })
  }
  return results
}
