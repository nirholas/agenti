import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { encodeDeployData, encodeFunctionData, erc20Abi, parseAbi, zeroHash, type Address, type Hex } from 'viem'
import type { EVMWallet } from '@agenti/core'
import type { A2ATask } from '@agenti/a2a'
import {
  contentHash, createInvoice, deployEscrow, deployQuorum, Escrow, invoiceArtifact, memoryInvoiceLedger, memoryNettingLedger, netStatements,
  payCompletedTask, PERMIT2, randomRequestId, runVerifiedTask, settleOwnTransfers, signPlan, signStatement, UndecidedTaskError, type LockTerms,
} from '../src/index.js'
import { broadcast, confirm, writerFor } from '../src/common.js'
import { startAnvil, type Anvil } from './anvil.js'

const contracts = new URL('../../contracts/', import.meta.url)
const mockAbi = parseAbi(['constructor(address owner)', 'function mint(address to, uint256 amount)'])

let chain: Anvil
let token: Address
let escrow: Escrow
let payer: EVMWallet, worker: EVMWallet, judge: EVMWallet

const balance = (of: EVMWallet | Address) =>
  chain.reader.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [typeof of === 'string' ? of : of.address] })
const terms = (over: Partial<LockTerms> = {}): LockTerms => ({
  requestId: randomRequestId(), payee: worker.address, attestor: judge.address, token, amount: 1_000n,
  deadline: Math.floor(Date.now() / 1000) + 3600, criteriaHash: contentHash('returns an even number'), ...over,
})

beforeAll(async () => {
  chain = await startAnvil({ chainId: 31337 })
  const owner = await chain.wallet()
  ;[payer, worker, judge] = [await chain.wallet(), await chain.wallet(), await chain.wallet()]
  // The real Permit2 runtime, at its real address.
  await chain.test.setCode({ address: PERMIT2, bytecode: readFileSync(new URL('test/deps/Permit2.runtime.hex', contracts), 'utf8').trim() as Hex })
  const artifact = JSON.parse(readFileSync(new URL('out/MockUSDG.sol/MockUSDG.json', contracts), 'utf8')) as { bytecode: { object: Hex } }
  const writer = writerFor(chain.connection, owner)
  const receipt = await confirm(chain.reader, await broadcast(writer, { data: encodeDeployData({ abi: mockAbi, bytecode: artifact.bytecode.object, args: [owner.address] }) }))
  token = receipt.contractAddress!
  await confirm(chain.reader, await broadcast(writer, { to: token, data: encodeFunctionData({ abi: mockAbi, functionName: 'mint', args: [payer.address, 1_000_000n] }) }))
  escrow = new Escrow(chain.connection, await deployEscrow(chain.connection, owner))
  await escrow.approve(payer, token)
})
afterAll(() => chain?.stop())

describe('escrow', () => {
  it('pays the worker when the result is accepted', async () => {
    const t = terms()
    const before = await balance(worker)
    const result = await runVerifiedTask({
      escrow, payer, terms: t,
      run: async () => {
        await escrow.assertFunded(t)
        return 42
      },
      verify: (n) => n % 2 === 0,
      attest: (verdict) => escrow.signVerdict(judge, verdict),
    })
    expect(result.status).toBe('released')
    expect((await balance(worker)) - before).toBe(1_000n)
    expect((await escrow.getLock(t.requestId)).status).toBe('released')
  })

  it('refunds when the result is rejected or the worker fails', async () => {
    const before = await balance(payer)
    const attest = (verdict: Parameters<Escrow['signVerdict']>[1]) => escrow.signVerdict(judge, verdict)
    const rejected = await runVerifiedTask({ escrow, payer, terms: terms(), run: async () => 41, verify: (n) => ({ accepted: n % 2 === 0, reason: 'odd' }), attest })
    expect(rejected).toMatchObject({ status: 'refunded', output: 41, reason: 'odd' })
    const crashed = await runVerifiedTask({ escrow, payer, terms: terms(), run: async () => { throw new Error('boom') }, verify: () => true, attest })
    expect(crashed).toMatchObject({ status: 'refunded', reason: 'The worker failed: boom' })
    expect(await balance(payer)).toBe(before)
  })

  it('keeps the money locked without a verdict, then returns it after the deadline', async () => {
    const t = terms({ deadline: Math.floor(Date.now() / 1000) + 3600 })
    const before = await balance(payer)
    const error = await runVerifiedTask({
      escrow, payer, terms: t, run: async () => 1,
      verify: () => { throw new Error('verifier down') },
      attest: (verdict) => escrow.signVerdict(judge, verdict),
    }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(UndecidedTaskError)
    expect((await escrow.getLock(t.requestId)).status).toBe('open')
    await expect(escrow.reclaim(worker, t.requestId)).rejects.toThrow()
    const snapshot = await chain.test.snapshot()
    await chain.sleep(3700)
    await escrow.reclaim(worker, t.requestId)
    expect(await balance(payer)).toBe(before)
    await chain.test.revert({ id: snapshot })
  })

  it('refuses a verdict from anyone but the named attestor, and changed terms', async () => {
    const t = terms()
    const lock = await escrow.signLock(payer, t)
    await expect(escrow.open(payer, { ...lock, terms: { ...t, payee: judge.address } })).rejects.toThrow('not signed by its payer')
    await escrow.open(worker, lock)
    const verdict = { requestId: t.requestId, responseHash: zeroHash, status: 200, accepted: true }
    await expect(escrow.execute(worker, await escrow.signVerdict(worker, verdict))).rejects.toThrow()
    await expect(escrow.assertFunded({ ...t, amount: 1_001n })).rejects.toThrow('different terms')
  })

  it('refuses to sign for an escrow that takes a fee the payer did not accept', async () => {
    const withFee = new Escrow(chain.connection, await deployEscrow(chain.connection, judge, { bps: 100, recipient: judge.address }))
    await expect(withFee.signLock(payer, terms())).rejects.toThrow('100 bps')
    await expect(withFee.signLock(payer, terms(), { maxFeeBps: 100 })).resolves.toBeDefined()
  })

  it('needs M of N members to agree', async () => {
    const members = [await chain.wallet(), await chain.wallet(), await chain.wallet()]
    const quorum = await deployQuorum(chain.connection, judge, members.map((m) => m.address), 2)
    const t = terms({ attestor: quorum })
    await escrow.open(payer, await escrow.signLock(payer, t))
    const verdict = { requestId: t.requestId, responseHash: contentHash('work'), status: 200, accepted: true }
    const votes = await Promise.all(members.map((m) => escrow.signVote(m, quorum, verdict)))
    await expect(escrow.combineVotes(quorum, verdict, [votes[0]!])).rejects.toThrow('do not reach the quorum')
    await expect(escrow.combineVotes(quorum, verdict, [votes[0]!, votes[0]!])).rejects.toThrow('do not reach the quorum')
    await expect(escrow.combineVotes(quorum, verdict, [votes[0]!, await escrow.signVote(payer, quorum, verdict)])).rejects.toThrow('do not reach the quorum')
    const before = await balance(worker)
    await escrow.execute(worker, await escrow.combineVotes(quorum, verdict, [votes[2]!, votes[0]!]))
    expect((await balance(worker)) - before).toBe(1_000n)
  })
})

describe('invoices and netting on chain', () => {
  it('pays a completed task once', async () => {
    const signed = await createInvoice(worker, { taskId: 'job-7', payer: payer.address, chainId: 31337, token, amount: 250n, expiresAt: Math.floor(Date.now() / 1000) + 600 })
    const task: A2ATask = { kind: 'task', id: 'job-7', status: { state: 'completed' }, artifacts: [invoiceArtifact(signed)] }
    const params = { taskId: 'job-7', payee: worker.address, chainId: 31337, token, maxAmount: 300n, wallet: payer, rpcUrl: chain.connection.rpcUrl, ledger: memoryInvoiceLedger() }
    const before = await balance(worker)
    const results = await Promise.allSettled([payCompletedTask(task, params), payCompletedTask(task, params)])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect((await balance(worker)) - before).toBe(250n)
  })

  it('settles three agents with the netted transfers only', async () => {
    const round = { periodId: 'r1', chainId: 31337, token }
    const owes = (to: EVMWallet, amount: bigint) => ({ counterparty: to.address, owes: amount, owed: 0n })
    const owed = (by: EVMWallet, amount: bigint) => ({ counterparty: by.address, owes: 0n, owed: amount })
    const statements = [
      await signStatement(payer, round, [owes(worker, 900n), owed(judge, 100n)]),
      await signStatement(worker, round, [owed(payer, 900n), owes(judge, 500n)]),
      await signStatement(judge, round, [owed(worker, 500n), owes(payer, 100n)]),
    ]
    const plan = await netStatements(statements)
    expect(plan.transfers).toHaveLength(2)
    const signatures = await Promise.all([payer, worker, judge].map((w) => signPlan(w, plan, statements)))
    const before = [await balance(payer), await balance(worker), await balance(judge)]
    const ledger = memoryNettingLedger()
    const settle = () => settleOwnTransfers({ plan, signatures, wallet: payer, rpcUrl: chain.connection.rpcUrl, ledger })
    expect(await settle()).toHaveLength(2)
    expect(await settle()).toHaveLength(0)
    const after = [await balance(payer), await balance(worker), await balance(judge)]
    expect(after.map((value, i) => value - before[i]!)).toEqual([-800n, 400n, 400n])
  })
})
