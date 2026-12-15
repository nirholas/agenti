import type { PluginManifest } from './types.js'

/**
 * The official plugins. Each plugin package builds itself from its entry here,
 * so this list, the generated page and the code cannot drift apart.
 */

const EVM_KEY = {
  key: 'evmPrivateKey',
  env: 'AGENTI_EVM_PRIVATE_KEY',
  secret: true,
  description: 'Key of the EVM wallet that signs.',
} as const

export const stripeManifest: PluginManifest = {
  name: 'stripe',
  package: '@agenti/plugin-stripe',
  version: '0.1.0',
  title: 'Stripe',
  description: 'Take card payments for an agent with Stripe Checkout or payment links, and pay the balance out to a bank account.',
  capabilities: ['accept-payments', 'payout'],
  config: [
    { key: 'secretKey', env: 'STRIPE_SECRET_KEY', required: true, secret: true, description: 'Stripe secret or restricted key.' },
    { key: 'webhookSecret', env: 'STRIPE_WEBHOOK_SECRET', required: false, secret: true, description: 'Signing secret of the webhook endpoint. Needed to verify webhooks.' },
    { key: 'maxPayoutMinor', env: 'STRIPE_MAX_PAYOUT_MINOR', required: false, secret: false, description: 'Largest single payout, in the currency\'s smallest unit. Payouts are refused until it is set.' },
  ],
  tools: [
    { name: 'stripe_create_checkout', description: 'Create a Stripe Checkout page for a one-time card payment and return its URL.', movesFunds: false },
    { name: 'stripe_create_payment_link', description: 'Create a reusable Stripe payment link and return its URL.', movesFunds: false },
    { name: 'stripe_get_checkout', description: 'Look up a Checkout Session and whether it was paid.', movesFunds: false },
    { name: 'stripe_get_balance', description: 'Available and pending Stripe balance per currency.', movesFunds: false },
    { name: 'stripe_create_payout', description: 'Pay out available balance to the bank account attached to the Stripe account.', movesFunds: true },
    { name: 'stripe_get_payout', description: 'Look up the status of a payout.', movesFunds: false },
  ],
  limits: [
    'Needs your own Stripe account. Payouts need a verified account with a bank account attached.',
    'A created payout is on its way, not delivered. Banks usually take days, and a payout can still fail.',
  ],
  providerDocs: 'https://docs.stripe.com/api',
}

export const bitrefillManifest: PluginManifest = {
  name: 'bitrefill',
  package: '@agenti/plugin-bitrefill',
  version: '0.1.0',
  title: 'Bitrefill',
  description: 'Buy gift cards, eSIMs and mobile top-ups with crypto or a Bitrefill balance.',
  capabilities: ['shop', 'pay'],
  config: [
    { key: 'apiKey', env: 'BITREFILL_API_KEY', required: true, secret: true, description: 'Bitrefill API key.' },
  ],
  tools: [
    { name: 'bitrefill_search', description: 'Search gift cards, top-ups and bill payments by name.', movesFunds: false },
    { name: 'bitrefill_list_esims', description: 'List eSIM data plans.', movesFunds: false },
    { name: 'bitrefill_get_product', description: 'Get a product with its packages and value range.', movesFunds: false },
    { name: 'bitrefill_check_phone_number', description: 'Find which operators can top up a phone number.', movesFunds: false },
    { name: 'bitrefill_get_balance', description: 'Bitrefill account balance.', movesFunds: false },
    { name: 'bitrefill_create_invoice', description: 'Order products. Returns a crypto address and amount to pay, or pays at once from the Bitrefill balance.', movesFunds: true },
    { name: 'bitrefill_get_invoice', description: 'Look up an invoice and its orders.', movesFunds: false },
    { name: 'bitrefill_get_order', description: 'Look up an order. Delivered orders include the redemption code.', movesFunds: false },
  ],
  limits: [
    'Needs your own Bitrefill API key.',
    'Invoices paid in crypto are paid by your wallet, not by this plugin. Send the exact amount to the exact address.',
    'Redemption codes are as good as cash. Do not put them in logs.',
  ],
  providerDocs: 'https://docs.bitrefill.com/docs/api-overview',
}

export const uniswapManifest: PluginManifest = {
  name: 'uniswap',
  package: '@agenti/plugin-uniswap',
  version: '0.1.0',
  title: 'Uniswap',
  description: 'Swap into the exact token a payment needs through Uniswap v3, with quotes read on chain and a hard cap on what is spent.',
  capabilities: ['swap', 'funding-provider'],
  config: [{ ...EVM_KEY, required: false }],
  tools: [
    { name: 'uniswap_quote', description: 'Quote what it costs to receive an exact amount of a token.', movesFunds: false },
    { name: 'uniswap_swap', description: 'Swap to receive an exact amount of a token, spending no more than a cap.', movesFunds: true },
  ],
  limits: [
    'Uniswap v3 pools on Ethereum, Base, Arbitrum and Polygon. v2 and v4 pools are not searched.',
    'Routes are direct or through the wrapped native token, with no splitting, so large trades can get a worse price than an aggregator.',
  ],
  providerDocs: 'https://developers.uniswap.org/docs/protocols/v3/overview',
}

export const bridgeManifest: PluginManifest = {
  name: 'bridge',
  package: '@agenti/plugin-bridge',
  version: '0.1.0',
  title: 'Bridge',
  description: 'Hold funds on one chain and pay on another, for example hold SOL and pay USDC on Base. Routes come from LI.FI.',
  capabilities: ['bridge', 'swap', 'funding-provider'],
  config: [
    { key: 'lifiApiKey', env: 'LIFI_API_KEY', required: false, secret: true, description: 'LI.FI API key. Only raises the rate limit.' },
    { ...EVM_KEY, required: false },
    { key: 'solanaPrivateKey', env: 'AGENTI_SOLANA_PRIVATE_KEY', required: false, secret: true, description: 'Key of the Solana wallet that signs.' },
  ],
  tools: [
    { name: 'bridge_quote', description: 'Quote what it costs to receive an amount of a token on another chain.', movesFunds: false },
    { name: 'bridge_transfer', description: 'Bridge funds and wait until they arrive on the destination chain.', movesFunds: true },
    { name: 'bridge_status', description: 'Check a transfer by its source transaction.', movesFunds: false },
  ],
  limits: [
    'Depends on LI.FI and the bridge it picks. A transfer can be refunded or fail after the source transaction lands.',
    'A refund usually arrives on the source chain and can take hours.',
  ],
  providerDocs: 'https://docs.li.fi',
}

export const paypalManifest: PluginManifest = {
  name: 'paypal',
  package: '@agenti/plugin-paypal',
  version: '0.1.0',
  title: 'PayPal',
  description: 'Collect PayPal payments with Orders and send money out with Payouts. Sandbox by default.',
  capabilities: ['accept-payments', 'payout'],
  config: [
    { key: 'clientId', env: 'PAYPAL_CLIENT_ID', required: true, secret: false, description: 'REST app client id.' },
    { key: 'clientSecret', env: 'PAYPAL_CLIENT_SECRET', required: true, secret: true, description: 'REST app secret.' },
    { key: 'environment', env: 'PAYPAL_ENVIRONMENT', required: false, secret: false, description: '"sandbox" (default) or "live".' },
    { key: 'webhookId', env: 'PAYPAL_WEBHOOK_ID', required: false, secret: false, description: 'Id of the webhook. Needed to verify webhooks.' },
    { key: 'maxPayoutMinor', env: 'PAYPAL_MAX_PAYOUT_MINOR', required: false, secret: false, description: 'Largest total of one payout batch, in the currency\'s smallest unit. Payouts are refused until it is set.' },
  ],
  tools: [
    { name: 'paypal_create_order', description: 'Create an order and return the link where the buyer approves it.', movesFunds: false },
    { name: 'paypal_capture_order', description: 'Collect the money for an order the buyer approved.', movesFunds: false },
    { name: 'paypal_get_order', description: 'Look up an order.', movesFunds: false },
    { name: 'paypal_create_payout', description: 'Send money from the PayPal balance to an email, phone number or PayPal id.', movesFunds: true },
    { name: 'paypal_get_payout', description: 'Look up a payout batch and each item in it.', movesFunds: false },
  ],
  limits: [
    'Needs your own PayPal business account. PayPal must approve the account for Payouts.',
    'PayPal moves fiat money. It does not buy or sell crypto, so this is a fiat account next to the agent wallet, not a converter.',
  ],
  providerDocs: 'https://developer.paypal.com/api/rest/',
}

export const lightningManifest: PluginManifest = {
  name: 'lightning',
  package: '@agenti/plugin-lightning',
  version: '0.1.0',
  title: 'Lightning',
  description: 'Pay and receive Bitcoin over Lightning through Nostr Wallet Connect, and pay L402 APIs.',
  capabilities: ['pay', 'accept-payments'],
  config: [
    { key: 'connectionString', env: 'NWC_URL', required: true, secret: true, description: 'nostr+walletconnect:// string from your Lightning wallet.' },
    { key: 'maxPaymentSats', env: 'LIGHTNING_MAX_PAYMENT_SATS', required: false, secret: false, description: 'Largest single payment in satoshis, before routing fees. Payments are refused until it is set.' },
  ],
  tools: [
    { name: 'lightning_get_balance', description: 'Wallet balance in millisatoshis.', movesFunds: false },
    { name: 'lightning_decode_invoice', description: 'Read the amount, description and expiry of a BOLT11 invoice.', movesFunds: false },
    { name: 'lightning_make_invoice', description: 'Create an invoice to get paid.', movesFunds: false },
    { name: 'lightning_lookup_invoice', description: 'Check whether an invoice was paid.', movesFunds: false },
    { name: 'lightning_pay_invoice', description: 'Pay a BOLT11 invoice, within the payment cap.', movesFunds: true },
    { name: 'lightning_fetch', description: 'Request a URL and pay its L402 challenge when it sends one, within the payment cap.', movesFunds: true },
  ],
  limits: [
    'Needs a Lightning wallet that supports Nostr Wallet Connect, such as Alby Hub.',
    'The cap covers the invoice amount. Routing fees are added by the wallet, so also set a budget on the wallet connection.',
  ],
  providerDocs: 'https://nwc.dev',
}

export const PLUGINS: readonly PluginManifest[] = [
  stripeManifest,
  bitrefillManifest,
  uniswapManifest,
  bridgeManifest,
  paypalManifest,
  lightningManifest,
]
