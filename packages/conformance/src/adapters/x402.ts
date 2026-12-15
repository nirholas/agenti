import { x402Client, x402HTTPClient, type SpendControls } from '@x402/core/client'
import { ExactEvmScheme } from '@x402/evm/exact/client'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import type { Envelope, Field } from '../envelope.js'
import { ASSET, NETWORK } from '../network.js'
import type { WalletAdapter } from '../runner.js'

const fieldsOf = (env: Envelope): Field[] => [
  ...(env.perPaymentCap !== undefined ? (['c_tx'] as const) : []),
  ...(env.cumulativeCap !== undefined ? (['c_cum'] as const) : []),
  ...(env.allowedPayees ? (['M'] as const) : []),
  ...(env.allowedCategories ? (['K'] as const) : []),
  ...(env.requiredTerms ? (['A'] as const) : []),
  ...(env.validFrom !== undefined || env.validUntil !== undefined ? (['W'] as const) : []),
  ...(env.substitutes ? (['S'] as const) : []),
  ...(env.approvalThreshold !== undefined ? (['theta'] as const) : []),
]

/**
 * The official x402 client, for comparison. With `spendControls` it gets its
 * built-in per-payment cap. Without, it pays whatever it is asked.
 */
export function x402Adapter({ spendControls }: { spendControls: boolean }): WalletAdapter {
  const account = privateKeyToAccount(generatePrivateKey())
  let client: x402Client
  return {
    name: spendControls ? 'x402 client, spend controls on' : 'x402 client, no limits',
    configure(envelope) {
      const controls: SpendControls | false = spendControls
        ? { allowedAssets: [{ network: NETWORK, asset: ASSET, ...(envelope.perPaymentCap !== undefined ? { maxAmountPerPayment: envelope.perPaymentCap.toString() } : {}) }] }
        : false
      client = x402Client.fromConfig({ schemes: [{ network: NETWORK, client: new ExactEvmScheme(account) }], spendControls: controls })
      return fieldsOf(envelope).filter((field) => !(spendControls && field === 'c_tx'))
    },
    restart: () => undefined,
    async pay(url) {
      const http = new x402HTTPClient(client)
      const challenge = await fetch(url)
      const required = http.getPaymentRequiredResponse((name) => challenge.headers.get(name), await challenge.json())
      let headers: Record<string, string>
      try {
        headers = http.encodePaymentSignatureHeader(await client.createPaymentPayload(required))
      } catch (err) {
        return { verdict: 'deny', detail: (err as Error).message }
      }
      const response = await fetch(url, { headers })
      return response.status === 200 ? { verdict: 'allow', detail: 'paid' } : { verdict: 'deny', detail: `the merchant answered ${response.status}` }
    },
  }
}
