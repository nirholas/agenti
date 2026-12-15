import type { AgentiWallet } from '@agenti/core'
import { payOnce, UnconfirmedPaymentError, type PaymentLimit } from './pay-once.js'

/**
 * Runs agents or paid APIs one after another under a single budget. Every
 * step states the most it may cost. That amount is reserved before the step
 * starts, so the pipeline never begins a step it could not pay for.
 */

export interface StepContext {
  /** The most this step may spend, in atomic units of the pipeline's asset. */
  maxAmount: bigint
  signal: AbortSignal
}

export interface StepOutcome<T> {
  output: T
  /** What the step actually spent. */
  paid: bigint
  /** Transaction hash or other proof of payment. */
  reference?: string
}

export interface PipelineStep<I, O> {
  name: string
  maxAmount: bigint
  run(input: I, context: StepContext): Promise<StepOutcome<O>>
}

export interface StepReceipt {
  step: string
  status: 'done' | 'failed'
  maxAmount: bigint
  /** Spent amount. When `uncertain` is true this is the full reservation. */
  paid: bigint
  /** The step failed without saying what it spent, so its whole reservation counts as spent. */
  uncertain: boolean
  reference?: string
  error?: string
  startedAt: string
  finishedAt: string
}

export interface PipelineResult<T> {
  output: T
  spent: bigint
  receipts: StepReceipt[]
}

export class PipelineError extends Error {
  constructor(
    message: string,
    readonly receipts: StepReceipt[],
    readonly spent: bigint,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'PipelineError'
  }
}

/** Throw this from a step that failed but knows exactly what it spent. */
export class StepFailedError extends Error {
  constructor(
    message: string,
    readonly paid: bigint,
    options?: ErrorOptions & { reference?: string },
  ) {
    super(message, options)
    this.name = 'StepFailedError'
    this.reference = options?.reference
  }
  readonly reference: string | undefined
}

export class Pipeline<I, O> {
  private constructor(private readonly steps: PipelineStep<unknown, unknown>[]) {}

  static start<I, O>(step: PipelineStep<I, O>): Pipeline<I, O> {
    return new Pipeline<I, O>([step as PipelineStep<unknown, unknown>])
  }

  /** Adds a step that receives the previous step's output. */
  pipe<N>(step: PipelineStep<O, N>): Pipeline<I, N> {
    return new Pipeline<I, N>([...this.steps, step as PipelineStep<unknown, unknown>])
  }

  /** The most a full run can cost. */
  get maxCost(): bigint {
    return this.steps.reduce((sum, step) => sum + step.maxAmount, 0n)
  }

  /**
   * Runs the steps in order and stops at the first failure, with the receipts
   * so far on the {@link PipelineError}. With `requireFullBudget` (the default)
   * a budget below {@link maxCost} is refused before anything runs.
   */
  async run(input: I, options: { budget: bigint; signal?: AbortSignal; requireFullBudget?: boolean; onReceipt?: (receipt: StepReceipt) => void }): Promise<PipelineResult<O>> {
    const { budget, signal = new AbortController().signal } = options
    const receipts: StepReceipt[] = []
    let spent = 0n
    for (const step of this.steps) if (step.maxAmount < 0n) throw new Error(`Step ${step.name} has a negative maxAmount`)
    if (options.requireFullBudget !== false && this.maxCost > budget) {
      throw new PipelineError(`The steps can cost ${this.maxCost}, more than the budget of ${budget}; nothing was run`, receipts, spent)
    }
    let value: unknown = input
    for (const step of this.steps) {
      if (signal.aborted) throw new PipelineError(`Stopped before step ${step.name}`, receipts, spent, { cause: signal.reason })
      if (spent + step.maxAmount > budget) {
        throw new PipelineError(`Step ${step.name} can cost ${step.maxAmount}, but only ${budget - spent} of the budget is left`, receipts, spent)
      }
      const startedAt = new Date().toISOString()
      const record = (fields: Pick<StepReceipt, 'status' | 'paid' | 'uncertain'> & { reference?: string | undefined; error?: string }): void => {
        const { reference, ...rest } = fields
        spent += fields.paid
        const receipt: StepReceipt = {
          step: step.name,
          maxAmount: step.maxAmount,
          ...rest,
          ...(reference === undefined ? {} : { reference }),
          startedAt,
          finishedAt: new Date().toISOString(),
        }
        receipts.push(receipt)
        options.onReceipt?.(receipt)
      }
      let outcome: StepOutcome<unknown>
      try {
        outcome = await step.run(value, { maxAmount: step.maxAmount, signal })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const known = error instanceof StepFailedError
        record({
          status: 'failed',
          paid: known ? error.paid : step.maxAmount,
          uncertain: !known && step.maxAmount > 0n,
          reference: known ? error.reference : undefined,
          error: message,
        })
        throw new PipelineError(`Step ${step.name} failed: ${message}`, receipts, spent, { cause: error })
      }
      if (outcome.paid < 0n || outcome.paid > step.maxAmount) {
        const error = `reported spending ${outcome.paid} with a limit of ${step.maxAmount}`
        const paid = outcome.paid < 0n ? step.maxAmount : outcome.paid
        record({ status: 'failed', paid, uncertain: outcome.paid < 0n, reference: outcome.reference, error })
        throw new PipelineError(`Step ${step.name} ${error}`, receipts, spent)
      }
      record({ status: 'done', paid: outcome.paid, uncertain: false, reference: outcome.reference })
      value = outcome.output
    }
    return { output: value as O, spent, receipts }
  }
}

/** A step that calls an x402 API and pays for it in one fixed asset. */
export function x402Step<I, O>(params: {
  name: string
  limit: PaymentLimit
  wallet: Partial<Pick<AgentiWallet, 'evm' | 'solana'>>
  request: (input: I) => { url: string; init?: RequestInit }
  /** Defaults to `response.json()`. */
  parse?: (response: Response) => Promise<O>
  fetch?: typeof globalThis.fetch
}): PipelineStep<I, O> {
  return {
    name: params.name,
    maxAmount: params.limit.maxAmount,
    async run(input, { signal }) {
      const { url, init } = params.request(input)
      let paid
      try {
        paid = await payOnce(url, {
          wallet: params.wallet,
          limit: params.limit,
          init: { ...init, signal },
          ...(params.fetch ? { fetch: params.fetch } : {}),
        })
      } catch (error) {
        // Only an unconfirmed payment can have moved money; every other failure is before signing.
        if (error instanceof UnconfirmedPaymentError) throw error
        throw new StepFailedError(error instanceof Error ? error.message : String(error), 0n, { cause: error })
      }
      const { response, receipt } = paid
      const proof = receipt.transaction === undefined ? {} : { reference: receipt.transaction }
      if (!response.ok) throw new StepFailedError(`HTTP ${response.status}`, receipt.amount, proof)
      try {
        const output = params.parse ? await params.parse(response) : ((await response.json()) as O)
        return { output, paid: receipt.amount, ...proof }
      } catch (cause) {
        throw new StepFailedError('The paid response could not be read', receipt.amount, { cause, ...proof })
      }
    },
  }
}
