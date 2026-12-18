/**
 * A facilitator with the bugs agents write most: a hardcoded "USDC" domain on
 * every chain, value >= amount, no time window, no version, network or asset
 * checks, and no balance check. It does check the recipient, so the suite has
 * to tell its failures apart rather than fail everything.
 */
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { getAddress, verifyTypedData, type Hex } from 'viem'
import { AUTHORIZATION_TYPES, type Authorization, type PaymentRequirements } from '../../x402/buyer.js'
import type { Running } from './sellers.js'

export async function brokenFacilitator(): Promise<Running> {
  const server = createServer((req, res) => {
    const send = (status: number, body: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }
    if (req.url === '/supported') return send(200, { kinds: [{ x402Version: 2, scheme: 'exact', network: 'eip155:8453' }, { x402Version: 2, scheme: 'exact', network: 'eip155:84532' }], extensions: [], signers: {} })
    let raw = ''
    req.on('data', (c: Buffer) => { raw += c.toString() })
    req.on('end', () => {
      void (async () => {
        const body = JSON.parse(raw) as { paymentPayload: { payload: { signature: Hex; authorization: Authorization } }; paymentRequirements: PaymentRequirements }
        const a = body.paymentPayload.payload.authorization
        const r = body.paymentRequirements
        const ok = await verifyTypedData({
          address: a.from,
          domain: { name: 'USDC', version: '2', chainId: Number(r.network.split(':')[1]), verifyingContract: getAddress(r.asset) },
          types: AUTHORIZATION_TYPES, primaryType: 'TransferWithAuthorization',
          message: { ...a, value: BigInt(a.value), validAfter: BigInt(a.validAfter), validBefore: BigInt(a.validBefore) },
          signature: body.paymentPayload.payload.signature,
        }).catch(() => false)
        if (!ok) return send(200, { isValid: false, invalidReason: 'invalid_signature' })
        if (getAddress(a.to) !== getAddress(r.payTo)) return send(200, { isValid: false, invalidReason: 'recipient_mismatch' })
        if (BigInt(a.value) < BigInt(r.amount)) return send(200, { isValid: false, invalidReason: 'amount_too_low' })
        if (req.url === '/settle') return send(200, { success: true, transaction: `0x${'ab'.repeat(32)}`, network: r.network })
        return send(200, { isValid: true, payer: a.from })
      })().catch(() => send(500, { error: 'crashed' }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections() }),
  }
}
