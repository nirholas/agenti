import { describe, expect, it } from 'vitest'
import { encodeAbiParameters, hashTypedData, keccak256, recoverTypedDataAddress, toHex, concat } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import {
  agentWalletTypedData,
  ERC8004_CHAINS,
  getAgentIdentity,
  getAgentWallet,
  getERC8004Chain,
  linkAgentWallet,
  registerAgent,
  unlinkAgentWallet,
} from '../identity.js'

describe('ERC-8004 chains', () => {
  it('finds a chain by name, id and CAIP-2 id', () => {
    expect(getERC8004Chain('base').viemChain.id).toBe(8453)
    expect(getERC8004Chain(8453).key).toBe('base')
    expect(getERC8004Chain('eip155:84532').key).toBe('base-sepolia')
  })

  it('refuses chains without a registry', () => {
    expect(() => getERC8004Chain('zksync')).toThrow(/Unknown chain/)
    expect(() => getERC8004Chain('moonbeam')).toThrow(/Unknown chain/)
  })

  it('never points a testnet at mainnet contracts', () => {
    expect(new Set(ERC8004_CHAINS.map((c) => c.viemChain.id)).size).toBe(ERC8004_CHAINS.length)
    for (const c of ERC8004_CHAINS) expect(c.contracts.identity.startsWith(c.testnet ? '0x8004A818' : '0x8004A169')).toBe(true)
  })
})

describe('agent wallet proof', () => {
  it('hashes exactly as the contract does', async () => {
    const wallet = privateKeyToAccount(generatePrivateKey())
    const owner = privateKeyToAccount(generatePrivateKey()).address
    const typed = agentWalletTypedData({ agentId: 7n, newWallet: wallet.address, owner, deadline: 1_800_000_000n, chain: 'base' })
    const structHash = keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'address' }, { type: 'uint256' }],
        [keccak256(toHex('AgentWalletSet(uint256 agentId,address newWallet,address owner,uint256 deadline)')), 7n, wallet.address, owner, 1_800_000_000n],
      ),
    )
    const domain = keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }],
        [
          keccak256(toHex('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)')),
          keccak256(toHex('ERC8004IdentityRegistry')),
          keccak256(toHex('1')),
          8453n,
          '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432',
        ],
      ),
    )
    expect(hashTypedData(typed)).toBe(keccak256(concat(['0x1901', domain, structHash])))
    const signature = await wallet.signTypedData(typed)
    expect(await recoverTypedDataAddress({ ...typed, signature })).toBe(wallet.address)
  })
})

describe('failure handling', () => {
  it('throws on an unreachable RPC instead of reporting a missing agent', async () => {
    await expect(getAgentIdentity(1n, 'base', { rpcUrl: 'http://127.0.0.1:9' })).rejects.toThrow()
  }, 20_000)

  it('rejects a malformed payment address before any transaction', async () => {
    await expect(
      registerAgent({ name: 'a', description: 'b', evmPrivateKey: generatePrivateKey(), paymentAddress: '0x12', rpcUrl: 'http://127.0.0.1:9' }),
    ).rejects.toThrow(/paymentAddress/)
  })
})

/**
 * Runs the write path against the real deployed registry on a local fork:
 *   anvil --fork-url https://mainnet.base.org --port 8599
 *   AGENTI_FORK_RPC_URL=http://127.0.0.1:8599 pnpm vitest run src/__tests__/identity.test.ts
 */
const fork = process.env['AGENTI_FORK_RPC_URL']
describe.skipIf(!fork)('on a Base fork', () => {
  it('registers, links a wallet, refuses a wrong signer and unlinks', async () => {
    const rpcUrl = fork as string
    const ownerPrivateKey = generatePrivateKey()
    const owner = privateKeyToAccount(ownerPrivateKey).address
    await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'anvil_setBalance', params: [owner, '0x8ac7230489e80000'] }),
    })
    const { tokenId } = await registerAgent({ name: 'Fork agent', description: 'test', evmPrivateKey: ownerPrivateKey, rpcUrl })
    expect((await getAgentIdentity(tokenId, 'base', { rpcUrl }))?.registrationData?.name).toBe('Fork agent')
    expect(await getAgentWallet(tokenId, 'base', { rpcUrl })).toBe(owner)

    const walletPrivateKey = generatePrivateKey()
    const wallet = privateKeyToAccount(walletPrivateKey).address
    await linkAgentWallet({ agentId: tokenId, ownerPrivateKey, walletPrivateKey, rpcUrl })
    expect(await getAgentWallet(tokenId, 'base', { rpcUrl })).toBe(wallet)

    const stranger = privateKeyToAccount(generatePrivateKey())
    await expect(
      linkAgentWallet({ agentId: tokenId, ownerPrivateKey, wallet, signWallet: (t) => stranger.signTypedData(t), rpcUrl }),
    ).rejects.toThrow()

    await unlinkAgentWallet({ agentId: tokenId, ownerPrivateKey, rpcUrl })
    expect(await getAgentWallet(tokenId, 'base', { rpcUrl })).toBeNull()
    expect(await getAgentIdentity(10n ** 30n, 'base', { rpcUrl })).toBeNull()
  }, 120_000)
})
