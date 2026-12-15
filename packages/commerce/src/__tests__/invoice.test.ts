import { describe, expect, it } from 'vitest'
import { generateEVMWallet } from '@agenti/core'
import type { A2ATask } from '@agenti/a2a'
import { createInvoice, invoiceArtifact, memoryInvoiceLedger, payCompletedTask, payInvoice, readInvoice, taskHash, verifyInvoice } from '../invoice.js'

const worker = generateEVMWallet()
const orchestrator = generateEVMWallet()
const token = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as const
const now = Math.floor(Date.now() / 1000)
const make = (over: object = {}) =>
  createInvoice(worker, { taskId: 'task-1', payer: orchestrator.address, chainId: 8453, token, amount: 500n, expiresAt: now + 600, ...over })
const agreed = { taskId: 'task-1', payee: worker.address, payer: orchestrator.address, chainId: 8453, token, maxAmount: 500n }
const payment = { ...agreed, wallet: orchestrator, rpcUrl: 'http://127.0.0.1:1' }

describe('invoices', () => {
  it('verifies against what was agreed', async () => {
    const invoice = await make()
    await expect(verifyInvoice(invoice, agreed)).resolves.toBeUndefined()
    const other = generateEVMWallet().address
    for (const [change, message] of [
      [{ taskId: 'task-2' }, 'another task'], [{ payee: other }, 'different agent'], [{ payer: other }, 'another payer'],
      [{ chainId: 1 }, 'another chain'], [{ token: other }, 'another token'], [{ maxAmount: 499n }, 'more than the agreed'], [{ now: now + 601 }, 'expired'],
    ] as const) {
      await expect(verifyInvoice(invoice, { ...agreed, ...change })).rejects.toThrow(message)
    }
    await expect(verifyInvoice({ ...invoice, invoice: { ...invoice.invoice, amount: 499n } }, agreed)).rejects.toThrow('not signed')
  })

  it('travels through an A2A task', async () => {
    const signed = await make()
    const task = JSON.parse(JSON.stringify({ kind: 'task', id: 'task-1', status: { state: 'completed' }, artifacts: [invoiceArtifact(signed)] })) as A2ATask
    expect(readInvoice(task)).toEqual(signed)
    expect(readInvoice({ ...task, artifacts: [] })).toBeUndefined()
  })

  it('does not pay unfinished, renamed, unaccepted or already paid tasks', async () => {
    const task: A2ATask = { kind: 'task', id: 'task-1', status: { state: 'completed' }, artifacts: [invoiceArtifact(await make())] }
    const ledger = memoryInvoiceLedger()
    const params = { ...payment, ledger }
    await expect(payCompletedTask({ ...task, status: { state: 'working' } }, params)).rejects.toThrow('not completed')
    await expect(payCompletedTask({ ...task, id: 'task-9' }, params)).rejects.toThrow('Expected task')
    await expect(payCompletedTask(task, { ...params, accept: () => false })).rejects.toThrow('not accepted')
    expect(ledger.entries.size).toBe(0)
    ledger.claim(`8453:${worker.address}:${taskHash('task-1')}`)
    await expect(payCompletedTask(task, params)).rejects.toThrow('already paid')
  })

  it('releases the claim when nothing was sent', async () => {
    const ledger = memoryInvoiceLedger()
    await expect(payInvoice(await make(), { ...payment, ledger })).rejects.toThrow()
    expect(ledger.entries.size).toBe(0)
  })
})
