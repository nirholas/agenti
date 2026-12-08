import { describe, it, expect } from 'vitest'
import { generateMcpServer } from '../abi/generator.js'
import type { AbiItem } from '../abi/parser.js'

const options = {
  contractAddress: '0x0000000000000000000000000000000000000001',
  contractName: 'Overloads',
  chain: 'base',
}

function toolNames(source: string): string[] {
  return [...source.matchAll(/server\.tool\(\n {2}'([^']+)'/g)].map((m) => m[1]!)
}

describe('generateMcpServer', () => {
  it('registers every overload of a function under a distinct tool name', () => {
    const abi: AbiItem[] = [
      {
        type: 'function',
        name: 'cancel',
        stateMutability: 'nonpayable',
        inputs: [{ name: 'nonce', type: 'bytes32' }],
        outputs: [],
      },
      {
        type: 'function',
        name: 'cancel',
        stateMutability: 'nonpayable',
        inputs: [
          { name: 'nonce', type: 'bytes32' },
          { name: 'signature', type: 'bytes' },
        ],
        outputs: [],
      },
      {
        type: 'function',
        name: 'totalSupply',
        stateMutability: 'view',
        inputs: [],
        outputs: [{ name: '', type: 'uint256' }],
      },
    ]
    const names = toolNames(generateMcpServer(abi, options))
    expect(names).toHaveLength(3)
    expect(new Set(names).size).toBe(3)
    expect(names).toContain('total_supply')
  })

  it('keeps the plain snake_case name for a function that is not overloaded', () => {
    const abi: AbiItem[] = [
      { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] },
    ]
    expect(toolNames(generateMcpServer(abi, options))).toEqual(['balance_of'])
  })
})
