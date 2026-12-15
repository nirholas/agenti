import { describe, expect, it, vi } from 'vitest'
import { generateWallet } from '@agenti/core'
import { Pipeline, PipelineError, StepFailedError, x402Step, type PipelineStep } from '../pipeline.js'

const step = <I, O>(name: string, maxAmount: bigint, run: PipelineStep<I, O>['run']): PipelineStep<I, O> => ({ name, maxAmount, run })
const failure = (run: Promise<unknown>) => run.then(() => { throw new Error('expected a failure') }, (e: unknown) => e as PipelineError)

describe('Pipeline', () => {
  it('passes outputs along and adds up what was really spent', async () => {
    const pipeline = Pipeline.start(step('a', 50n, async (n: number) => ({ output: n + 1, paid: 20n, reference: '0x1' }))).pipe(
      step('b', 50n, async (n: number) => ({ output: `#${n}`, paid: 50n })),
    )
    const result = await pipeline.run(1, { budget: 100n })
    expect(result).toMatchObject({ output: '#2', spent: 70n })
    expect(result.receipts.map((r) => [r.step, r.status, r.paid, r.reference])).toEqual([['a', 'done', 20n, '0x1'], ['b', 'done', 50n, undefined]])
  })

  it('runs nothing when the budget cannot cover the whole pipeline', async () => {
    const run = vi.fn()
    const error = await failure(Pipeline.start(step('a', 60n, run)).pipe(step('b', 60n, run)).run(0, { budget: 100n }))
    expect(error.message).toContain('nothing was run')
    expect(run).not.toHaveBeenCalled()
  })

  it('can run on actual spend, and still never starts a step it cannot cover', async () => {
    const cheap = step('a', 60n, async () => ({ output: 1, paid: 10n }))
    const dear = step('a', 60n, async () => ({ output: 1, paid: 60n }))
    const last = vi.fn(async () => ({ output: 2, paid: 60n }))
    const options = { budget: 100n, requireFullBudget: false }
    expect((await Pipeline.start(cheap).pipe(step('b', 60n, last)).run(0, options)).spent).toBe(70n)
    last.mockClear()
    const error = await failure(Pipeline.start(dear).pipe(step('b', 60n, last)).run(0, options))
    expect(error.spent).toBe(60n)
    expect(last).not.toHaveBeenCalled()
  })

  it('stops at the first failure and counts an unknown spend in full', async () => {
    const next = vi.fn()
    const error = await failure(
      Pipeline.start(step('a', 30n, async () => ({ output: 1, paid: 30n })))
        .pipe(step('b', 40n, async () => { throw new Error('socket closed') }))
        .pipe(step('c', 10n, next))
        .run(0, { budget: 100n }),
    )
    expect(error).toBeInstanceOf(PipelineError)
    expect(error.spent).toBe(70n)
    expect(error.receipts[1]).toMatchObject({ status: 'failed', paid: 40n, uncertain: true, error: 'socket closed' })
    expect(next).not.toHaveBeenCalled()
    const known = await failure(Pipeline.start(step('a', 30n, async () => { throw new StepFailedError('no', 0n) })).run(0, { budget: 30n }))
    expect(known.receipts[0]).toMatchObject({ paid: 0n, uncertain: false })
  })

  it('treats an overspend as a failure and honours abort', async () => {
    const over = await failure(Pipeline.start(step('a', 10n, async () => ({ output: 1, paid: 11n }))).run(0, { budget: 20n }))
    expect(over.message).toContain('reported spending 11')
    expect(over.spent).toBe(11n)
    const controller = new AbortController()
    const aborted = await failure(
      Pipeline.start(step('a', 1n, async () => { controller.abort(); return { output: 1, paid: 1n } }))
        .pipe(step('b', 1n, async () => ({ output: 1, paid: 1n })))
        .run(0, { budget: 2n, signal: controller.signal }),
    )
    expect(aborted.receipts).toHaveLength(1)
  })
})

describe('x402Step', () => {
  const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
  const PAYEE = '0x000000000000000000000000000000000000dEaD'
  const accept = (over: object = {}) => ({ scheme: 'exact', network: 'eip155:8453', asset: USDC, payTo: PAYEE, amount: '1000', maxTimeoutSeconds: 60, extra: { name: 'USD Coin', version: '2' }, ...over })
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64')
  const server = (accepts: object[], paid: () => Response | Promise<Response>) =>
    vi.fn(async (_url: string, init?: RequestInit) =>
      new Headers(init?.headers).has('PAYMENT-SIGNATURE')
        ? paid()
        : new Response('{}', { status: 402, headers: { 'PAYMENT-REQUIRED': encode({ x402Version: 2, resource: { url: 'https://api.test' }, accepts }) } }),
    )
  const settled = (status = 200) =>
    Response.json({ answer: 42 }, { status, headers: { 'PAYMENT-RESPONSE': encode({ success: true, transaction: '0xabc', network: 'eip155:8453' }) } })
  const run = (fetch: ReturnType<typeof server>, maxAmount = 1000n) =>
    Pipeline.start(
      x402Step<string, { answer: number }>({
        name: 'api', limit: { network: 'eip155:8453', asset: USDC, maxAmount }, wallet: generateWallet(),
        request: (q) => ({ url: `https://api.test/?q=${q}` }), fetch: fetch as unknown as typeof globalThis.fetch,
      }),
    ).run('x', { budget: 1000n })

  it('pays once and returns the receipt', async () => {
    const fetch = server([accept()], () => settled())
    expect(await run(fetch)).toMatchObject({ output: { answer: 42 }, spent: 1000n, receipts: [{ reference: '0xabc' }] })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('signs nothing above the limit or in another asset', async () => {
    const dear = server([accept({ amount: '1001' })], () => settled())
    expect((await failure(run(dear))).message).toContain('nothing was signed')
    const foreign = server([accept({ asset: PAYEE })], () => settled())
    const error = await failure(run(foreign))
    expect(error.spent).toBe(0n)
    expect(dear).toHaveBeenCalledTimes(1)
    expect(foreign).toHaveBeenCalledTimes(1)
  })

  it('counts a payment without a receipt as spent', async () => {
    const dropped = await failure(run(server([accept()], () => Promise.reject(new TypeError('fetch failed')))))
    expect(dropped).toMatchObject({ spent: 1000n, receipts: [{ uncertain: true }] })
    const noReceipt = await failure(run(server([accept()], () => Response.json({}))))
    expect(noReceipt.receipts[0]).toMatchObject({ uncertain: true })
    const served500 = await failure(run(server([accept()], () => settled(500))))
    expect(served500.receipts[0]).toMatchObject({ paid: 1000n, uncertain: false, reference: '0xabc' })
  })
})
