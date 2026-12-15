import { describe, expect, it } from 'vitest'
import { generateEVMWallet, type EVMWallet } from '@agenti/core'
import { getAddress, type Address } from 'viem'
import { assertPlanApproved, minimalTransfers, netStatements, signPlan, signStatement, settleOwnTransfers, memoryNettingLedger, type NettingTerms } from '../netting.js'

const terms: NettingTerms = { periodId: '2026-W50', chainId: 8453, token: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' }
const wallets = Array.from({ length: 4 }, generateEVMWallet) as [EVMWallet, EVMWallet, EVMWallet, EVMWallet]
const [a, b, c, d] = wallets

/** debts: [debtor, creditor, amount] */
const statementsFor = (debts: [EVMWallet, EVMWallet, bigint][], parties: EVMWallet[]) =>
  Promise.all(
    parties.map((self) => {
      const entries = parties
        .filter((other) => other !== self)
        .map((other) => ({
          counterparty: other.address,
          owes: debts.filter(([x, y]) => x === self && y === other).reduce((s, [, , v]) => s + v, 0n),
          owed: debts.filter(([x, y]) => x === other && y === self).reduce((s, [, , v]) => s + v, 0n),
        }))
        .filter(({ owes, owed }) => owes || owed)
      return signStatement(self, terms, entries)
    }),
  )

const apply = (balances: { party: Address; balance: bigint }[], transfers: { from: Address; to: Address; amount: bigint }[]) => {
  const left = new Map(balances.map(({ party, balance }) => [party, balance]))
  for (const { from, to, amount } of transfers) {
    expect(amount > 0n).toBe(true)
    left.set(from, (left.get(from) ?? 0n) + amount)
    left.set(to, (left.get(to) ?? 0n) - amount)
  }
  return [...left.values()].every((v) => v === 0n)
}

describe('netting', () => {
  it('cancels a cycle and moves only the difference', async () => {
    const plan = await netStatements(await statementsFor([[a, b, 100n], [b, c, 100n], [c, a, 70n]], [a, b, c]))
    expect(plan.transfers).toEqual([{ from: getAddress(a.address), to: getAddress(c.address), amount: 30n }])
    expect(plan.grossAmount).toBe(270n)
    expect(plan.minimal).toBe(true)
  })

  it('gives the same plan whatever the statement order', async () => {
    const statements = await statementsFor([[a, b, 5n], [c, d, 9n], [d, a, 2n]], wallets)
    expect((await netStatements([...statements].reverse())).hash).toBe((await netStatements(statements)).hash)
  })

  it('refuses disagreement, missing parties, forged and mixed statements', async () => {
    const good = await statementsFor([[a, b, 100n]], [a, b])
    const lie = await signStatement(b, terms, [{ counterparty: a.address, owes: 0n, owed: 101n }])
    await expect(netStatements([good[0]!, lie])).rejects.toThrow('disagree')
    await expect(netStatements([good[0]!])).rejects.toThrow('sent no statement')
    await expect(netStatements([good[0]!, { ...good[1]!, entries: [{ counterparty: a.address, owes: 0n, owed: 1n }] }])).rejects.toThrow('signed by')
    await expect(netStatements([good[0]!, await signStatement(b, { ...terms, periodId: 'x' }, [{ counterparty: a.address, owes: 0n, owed: 100n }])])).rejects.toThrow('different rounds')
    await expect(netStatements([good[0]!, good[0]!])).rejects.toThrow('two statements')
    const silent = await signStatement(b, terms, [])
    await expect(netStatements([good[0]!, silent])).rejects.toThrow('disagree')
  })

  it('finds the zero-sum groups a greedy match misses', () => {
    const party = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Address
    const balances = [5n, -5n, 4n, 3n, -7n, 8n, -2n, -6n].map((balance, i) => ({ party: party(i + 1), balance }))
    const { transfers, minimal } = minimalTransfers(balances)
    expect(minimal).toBe(true)
    expect(transfers).toHaveLength(5)
    expect(apply(balances, transfers)).toBe(true)
  })

  it('matches a brute-force minimum and always settles random balances', () => {
    const party = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Address
    const most = (values: bigint[]): number => {
      // Largest number of zero-sum groups, by trying every group that holds the first value.
      if (values.length === 0) return 0
      let best = 0
      for (let mask = 1; mask < 1 << values.length; mask += 2) {
        const group = values.filter((_, i) => mask & (1 << i))
        if (group.reduce((s, v) => s + v, 0n) !== 0n) continue
        best = Math.max(best, 1 + most(values.filter((_, i) => !(mask & (1 << i)))))
      }
      return best
    }
    let seed = 7
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648)
    for (let round = 0; round < 60; round++) {
      const values = Array.from({ length: 2 + (random() % 6) }, () => BigInt((random() % 13) - 6)).filter((v) => v !== 0n)
      const sum = values.reduce((s, v) => s + v, 0n)
      if (sum !== 0n) values.push(-sum)
      const balances = values.map((balance, i) => ({ party: party(i + 1), balance }))
      const { transfers } = minimalTransfers(balances)
      expect(apply(balances, transfers)).toBe(true)
      expect(transfers).toHaveLength(values.length - most(values))
    }
  })

  it('handles more parties than the exact search covers', () => {
    const balances = Array.from({ length: 40 }, (_, i) => ({ party: `0x${(i + 1).toString(16).padStart(40, '0')}` as Address, balance: BigInt(i % 2 ? -(i + 1) : i + 2) }))
    const { transfers, minimal } = minimalTransfers(balances)
    expect(minimal).toBe(false)
    expect(transfers.length).toBeLessThan(40)
    expect(apply(balances, transfers)).toBe(true)
    expect(() => minimalTransfers([{ party: a.address, balance: 1n }])).toThrow('sum to zero')
  })

  it('needs every signature on exactly this plan before paying', async () => {
    const statements = await statementsFor([[a, b, 10n]], [a, b])
    const plan = await netStatements(statements)
    const signatures = [await signPlan(a, plan, statements), await signPlan(b, plan, statements)]
    await expect(assertPlanApproved(plan, signatures)).resolves.toBeUndefined()
    await expect(assertPlanApproved(plan, signatures.slice(0, 1))).rejects.toThrow('Missing plan signatures')
    const tampered = { ...plan, transfers: [{ ...plan.transfers[0]!, amount: 1n }] }
    await expect(assertPlanApproved(tampered, signatures)).rejects.toThrow('changed')
    await expect(signPlan(a, tampered, statements)).rejects.toThrow('does not follow')
    await expect(signPlan(c, plan, statements)).rejects.toThrow('not part of')
    await expect(settleOwnTransfers({ plan, signatures: [], wallet: a, rpcUrl: 'http://127.0.0.1:1', ledger: memoryNettingLedger() })).rejects.toThrow('Missing')
  })
})
