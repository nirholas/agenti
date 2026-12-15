import type { Client } from 'viem'
import { nonceManager } from 'viem/accounts'

const queues = new Map<string, Promise<unknown>>()

/**
 * Broadcasts from the settler wallet one at a time per chain, each with its own
 * nonce. Settlements that arrive together would otherwise all be given the same
 * one, and every request but the first would fail although it was paid.
 *
 * Only the broadcast is queued. Waiting for receipts still runs in parallel.
 */
export function submitInOrder<T>(
  settler: { address: `0x${string}`; chainId: number; client: Client },
  broadcast: (nonce: number) => Promise<T>,
): Promise<T> {
  const key = `${settler.chainId}:${settler.address.toLowerCase()}`
  const run = async (): Promise<T> => {
    const nonce = await nonceManager.consume({ ...settler, client: settler.client as never })
    try {
      return await broadcast(nonce)
    } catch (err) {
      // Unused, or used in a way only the chain knows: ask it again next time.
      nonceManager.reset(settler)
      throw err
    }
  }
  const result = (queues.get(key) ?? Promise.resolve()).then(run, run)
  const settled = result.catch(() => undefined).then(() => {
    if (queues.get(key) === settled) queues.delete(key)
  })
  queues.set(key, settled)
  return result
}
