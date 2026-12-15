import { describe, expect, it, vi } from 'vitest'
import { HttpRequestError, TransactionReceiptNotFoundError } from 'viem'
import { Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js'
import { generateWallet } from '@agenti/core'
import { TransferUnconfirmedError, broadcastEvm, confirmSolana, solanaSignature } from '../send.js'
import { sendGasless } from '../gasless.js'

const HASH = `0x${'ab'.repeat(32)}` as const
const offline = () => new HttpRequestError({ url: 'http://rpc', details: 'socket hang up' })
const notFound = () => new TransactionReceiptNotFoundError({ hash: HASH })
const receipt = { status: 'success', transactionHash: HASH } as never

/** Each list is played in order; the last entry repeats. Errors are thrown. */
const script = (...steps: unknown[]) => {
  let i = 0
  return vi.fn(async () => {
    const step = steps[Math.min(i++, steps.length - 1)]
    if (step instanceof Error) throw step
    return step as never
  })
}
const evm = (send: unknown[], receipts: unknown[], counts: unknown[] = [0], timeoutMs = 150) => {
  const client = { sendRawTransaction: script(...send), getTransactionReceipt: script(...receipts), getTransactionCount: script(...counts) }
  const onRejected = vi.fn()
  const run = broadcastEvm({ client: client as never, serialized: '0x02', hash: HASH, nonce: 7, from: '0x1111111111111111111111111111111111111111', chain: 'base', timeoutMs, pollMs: 1, onRejected })
  return { client, onRejected, run }
}

describe('broadcastEvm', () => {
  it('rides out RPC failures and returns the receipt', async () => {
    const { run, client } = evm([offline()], [offline(), notFound(), receipt])
    await expect(run).resolves.toBe(receipt)
    expect(client.sendRawTransaction).toHaveBeenCalledTimes(1)
  })

  it('reports a clear rejection as nothing sent, and frees the nonce', async () => {
    const { run, onRejected } = evm([new Error('insufficient funds for gas * price + value')], [notFound()])
    const err = await run.catch((e: unknown) => e)
    expect(err).not.toBeInstanceOf(TransferUnconfirmedError)
    expect(String(err)).toMatch(/nothing was sent/)
    expect(onRejected).toHaveBeenCalled()
  })

  it('does not believe a rejection after an attempt that may have got through', async () => {
    const { run, onRejected } = evm([offline(), new Error('nonce too low')], [notFound()])
    await expect(run).rejects.toMatchObject({ name: 'TransferUnconfirmedError', hash: HASH })
    expect(onRejected).not.toHaveBeenCalled()
  })

  it.each([['a lost broadcast', [offline()]], ['no receipt', [HASH]]])('carries the hash after %s', async (_name, send) => {
    await expect(evm(send, [notFound()]).run).rejects.toMatchObject({ name: 'TransferUnconfirmedError', hash: HASH, chain: 'base' })
  })

  it('finds its own receipt when the nonce was used, and stays unsure otherwise', async () => {
    const missing = Array.from({ length: 5 }, notFound)
    await expect(evm([HASH], [...missing, receipt], [8]).run).resolves.toBe(receipt)
    await expect(evm([HASH], [notFound()], [8], 5_000).run).rejects.toThrow(/used nonce 7/)
  })
})

describe('confirmSolana', () => {
  const payer = Keypair.generate()
  const tx = new Transaction({ feePayer: payer.publicKey, blockhash: PublicKey.default.toBase58(), lastValidBlockHeight: 100 })
    .add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: payer.publicKey, lamports: 1 }))
  tx.sign(payer)
  const serialized = tx.serialize()
  const signature = solanaSignature(serialized)
  const status = (value: unknown) => ({ context: { slot: 1 }, value: [value] })
  const run = (statuses: unknown[], heights: unknown[], sends: unknown[] = [signature]) =>
    confirmSolana({ getSignatureStatuses: script(...statuses), getBlockHeight: script(...heights), sendRawTransaction: script(...sends) } as never, serialized, 100, 'solana', 100, 1)

  it('retries failed sends, status reads and height reads', async () => {
    const landed = status({ confirmationStatus: 'confirmed', err: null })
    await expect(run([offline(), status(null), landed], [offline(), 50], [offline()])).resolves.toBe(signature)
  })

  it.each([['status reads', [offline()], [50]], ['height reads', [status(null)], [offline()]]])('stays unsure when %s keep failing', async (_name, statuses, heights) => {
    await expect(run(statuses, heights)).rejects.toMatchObject({ name: 'TransferUnconfirmedError', hash: signature })
  })

  it('says nothing was sent only after a final look at an expired transaction', async () => {
    await expect(run([status(null)], [101])).rejects.toThrow(/expired .* nothing was sent/)
    await expect(run([status(null), status({ confirmationStatus: 'finalized', err: null })], [101])).resolves.toBe(signature)
    // Expired, but the final look itself failed: still unknown.
    await expect(run([status(null), offline()], [101])).rejects.toMatchObject({ name: 'TransferUnconfirmedError' })
  })

  it('reports an on-chain failure as a failure', async () => {
    const err = await run([status({ confirmationStatus: 'confirmed', err: { InstructionError: [0, 'x'] } })], [50]).catch((e: unknown) => e)
    expect(err).not.toBeInstanceOf(TransferUnconfirmedError)
  })
})

describe('sendGasless when the facilitator goes quiet', () => {
  const wallet = generateWallet()
  const settleWith = async (settle: () => Response) => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
      if (url.endsWith('/supported')) return json({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'eip155:8453' }], extensions: [], signers: {} })
      if (url.endsWith('/verify')) return json({ isValid: true, payer: wallet.evm.address })
      if (url.endsWith('/settle')) return settle()
      throw new Error('rpc down')
    }))
    try {
      return await sendGasless(wallet, { to: generateWallet().evm.address, amount: '1', chain: 'base', facilitatorUrl: 'http://fac', timeoutMs: 50 }).catch((e: unknown) => e)
    } finally {
      vi.unstubAllGlobals()
    }
  }
  it.each([
    ['a dropped connection', () => { throw new TypeError('fetch failed') }],
    ['an error page', () => new Response('bad gateway', { status: 502 })],
    ['a reported failure', () => new Response(JSON.stringify({ success: false, errorReason: 'settle_timeout', transaction: '', network: 'eip155:8453' }), { headers: { 'content-type': 'application/json' } })],
  ])('is unconfirmed, with a safe retry time, after %s', async (_name, settle) => {
    const err = (await settleWith(settle)) as TransferUnconfirmedError
    expect(err).toBeInstanceOf(TransferUnconfirmedError)
    expect(err.safeToRetryAfter!.getTime()).toBeGreaterThan(Date.now() + 120_000)
  })
  it('keeps the hash when the chain cannot confirm it', async () => {
    const err = await settleWith(() => new Response(JSON.stringify({ success: true, transaction: HASH, network: 'eip155:8453' }), { headers: { 'content-type': 'application/json' } }))
    expect(err).toMatchObject({ name: 'TransferUnconfirmedError', hash: HASH })
  }, 30_000)
})
