/**
 * Example 9: Buy a gift card with USDC on Base through Bitrefill
 *
 * This spends real money. Without CONFIRM=yes it stops after showing the product.
 *
 *   EVM_KEY=0x... BITREFILL_API_KEY=... CONFIRM=yes npx tsx 09-bitrefill-purchase.ts
 *
 * Optional: QUERY (default "Amazon"), COUNTRY (default "US"), MAX_USDC (default "30").
 */
import { agenti } from '@agenti/sdk'
import { BitrefillClient } from '@agenti/plugin-bitrefill'

const { EVM_KEY, BITREFILL_API_KEY, QUERY = 'Amazon', COUNTRY = 'US', MAX_USDC = '30', CONFIRM } = process.env
if (!EVM_KEY || !BITREFILL_API_KEY) throw new Error('Set EVM_KEY and BITREFILL_API_KEY')

const bitrefill = new BitrefillClient({ apiKey: BITREFILL_API_KEY })
const products = await bitrefill.search(QUERY, { country: COUNTRY })
const product = products.find((p) => p.inStock !== false && p.packages.length > 0)
const choice = product?.packages[0]
if (!product || !choice) throw new Error(`No ${QUERY} product with fixed values is in stock in ${COUNTRY}`)
console.log(`${product.name}: ${choice.value} ${product.currency ?? ''}`)

if (CONFIRM !== 'yes') {
  console.log('Set CONFIRM=yes to buy it.')
} else {
  const invoice = await bitrefill.createInvoice({
    products: [{ productId: product.id, packageId: choice.id }],
    paymentMethod: 'usdc_base',
  })
  const { address, price } = invoice.payment
  if (!address || !price) throw new Error(`Invoice ${invoice.id} has no payment details`)

  // Bitrefill needs the exact amount at the exact address. maxAmount stops a surprise price.
  const agent = agenti({ evm: { privateKey: EVM_KEY as `0x${string}` } })
  const payment = await agent.send({ to: address, amount: price, token: 'USDC', chain: 'base', maxAmount: MAX_USDC })
  console.log(`Paid ${price} USDC: ${payment.explorerUrl ?? payment.hash}`)

  for (let attempt = 0; attempt < 60; attempt++) {
    const current = await bitrefill.getInvoice(invoice.id)
    console.log(`Invoice ${current.id}: ${current.status}`)
    if (['complete', 'blocked', 'denied', 'payment_error'].includes(current.status)) break
    await new Promise((resolve) => setTimeout(resolve, 5_000))
  }
  // The redemption code is like cash, so this does not print it. Read it with bitrefill.getOrder(id).
}
