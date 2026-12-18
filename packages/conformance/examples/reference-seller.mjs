/**
 * A correct x402 seller on the official @x402/express middleware, to see what
 * passing looks like:
 *
 *   node packages/conformance/dist/bin.js seller \
 *     --start "node packages/conformance/examples/reference-seller.mjs" \
 *     --url "http://127.0.0.1:{port}" --route "GET /weather" --route "GET /premium" \
 *     --env PAY_TO=0xYourAddress
 *
 * Reads FACILITATOR_URL, PORT and PAY_TO (required). Base mainnet USDC, $0.01 and $0.10.
 */
import express from 'express'
import { HTTPFacilitatorClient } from '@x402/core/server'
import { paymentMiddleware, x402ResourceServer } from '@x402/express'
import { ExactEvmScheme } from '@x402/evm/exact/server'

const facilitator = process.env.FACILITATOR_URL
const payTo = process.env.PAY_TO
if (!facilitator) throw new Error('Set FACILITATOR_URL')
// No default payee: a wrong default sends real money to someone else, or nowhere.
if (!payTo) throw new Error('Set PAY_TO to an address you control')

const app = express()
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Expose-Headers', 'PAYMENT-REQUIRED, PAYMENT-RESPONSE')
  if (req.method !== 'OPTIONS') return next()
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, PAYMENT-SIGNATURE')
  res.status(204).end()
})
const server = new x402ResourceServer(new HTTPFacilitatorClient({ url: facilitator })).register('eip155:8453', new ExactEvmScheme())
app.use(paymentMiddleware({
  'GET /weather': { accepts: [{ scheme: 'exact', price: '$0.01', network: 'eip155:8453', payTo }], description: 'Weather' },
  'GET /premium': { accepts: [{ scheme: 'exact', price: '$0.10', network: 'eip155:8453', payTo }], description: 'Premium weather' },
}, server))
app.get('/weather', (_req, res) => res.json({ report: 'sunny' }))
app.get('/premium', (_req, res) => res.json({ report: 'sunny, 24 °C, wind 3 m/s' }))
app.listen(Number(process.env.PORT ?? 4021), '127.0.0.1', () => console.log(`listening on ${process.env.PORT ?? 4021}`))
