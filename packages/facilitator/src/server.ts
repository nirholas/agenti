import { Hono } from 'hono'
import { createPublicClient, http, formatUnits, formatEther } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { verify, settle } from './dispatch.js'
import { CHAINS, settleableToken } from './chains.js'
import { supportedExtensions } from './permit2.js'
import { SOLANA_NETWORKS } from './solana/networks.js'
import type { FacilitatorConfig, PaymentPayload, PaymentRequired } from './types.js'

const ERC20_BALANCE_ABI = [
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
] as const

/** agenti's own body ({ payment, requirements }) or the standard x402 one. */
interface VerifyBody {
  payment?: PaymentPayload
  requirements?: PaymentRequired
  paymentPayload?: PaymentPayload & { accepted?: { scheme?: string; network?: string } }
  paymentRequirements?: PaymentRequired
}

/**
 * Reads either body shape. x402 v2 nests the scheme and network inside
 * `accepted`; everything downstream reads them at the top level.
 */
function readBody(body: VerifyBody): { payment: PaymentPayload; requirements: PaymentRequired; standard: boolean } | undefined {
  const raw = body.payment ?? body.paymentPayload
  const requirements = body.requirements ?? body.paymentRequirements
  if (!raw || !requirements) return undefined
  const accepted = (raw as { accepted?: { scheme?: string; network?: string } }).accepted
  const payment = { ...raw, scheme: raw.scheme ?? accepted?.scheme, network: raw.network ?? accepted?.network } as PaymentPayload
  return { payment, requirements, standard: !body.payment }
}

function payerOf(payment: PaymentPayload): string | undefined {
  const payload = payment?.payload as { authorization?: { from?: string }; permit2Authorization?: { from?: string }; payer?: string } | undefined
  const payer = payload?.authorization?.from ?? payload?.permit2Authorization?.from ?? payload?.payer
  return typeof payer === 'string' ? payer : undefined
}

/** Reads a JSON body, or undefined when it is not JSON. */
async function jsonBody(c: { req: { json<T>(): Promise<T> } }): Promise<VerifyBody | undefined> {
  try {
    const body = await c.req.json<unknown>()
    return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as VerifyBody) : undefined
  } catch {
    return undefined
  }
}

/** Requests are x402 v2: /supported advertises nothing else. */
function versionOf(body: VerifyBody, payment: PaymentPayload): unknown {
  return (body as { x402Version?: unknown }).x402Version ?? payment.x402Version
}

export function createFacilitator(userConfig: FacilitatorConfig = {}): Hono {
  // Simulation is what checks the payer's balance and the chain's nonce state.
  const config: FacilitatorConfig = { ...userConfig, simulate: userConfig.simulate ?? true }
  const app = new Hono()

  app.get('/health', (c) =>
    c.json({
      status: 'ok',
      chains: [...CHAINS.map((ch) => ch.caip2), ...SOLANA_NETWORKS.map((n) => n.caip2)],
      evm: CHAINS.map((ch) => ch.caip2),
      solana: SOLANA_NETWORKS.map((n) => n.caip2),
      settlement: config.settlerPrivateKey ? 'enabled' : 'solana-only',
    }),
  )

  app.get('/supported', (c) => {
    const signers = config.settlerPrivateKey ? { 'eip155:*': [privateKeyToAccount(config.settlerPrivateKey).address] } : {}
    const advertised = config.networks ? CHAINS.filter((chain) => config.networks!.includes(chain.caip2)) : CHAINS
    const evm = config.settlerPrivateKey ? advertised.map((chain) => ({ x402Version: 2, scheme: 'exact', network: chain.caip2 })) : []
    // Native coins need no settler: the payer already sent the transfer.
    const native = [...CHAINS, ...SOLANA_NETWORKS].map((chain) => ({ x402Version: 2, scheme: 'native', network: chain.caip2 }))
    return c.json({ kinds: [...evm, ...native], extensions: supportedExtensions(config), signers })
  })

  app.post('/verify', async (c) => {
    const raw = await jsonBody(c)
    const body = raw && readBody(raw)
    if (!raw || !body) return c.json({ valid: false, isValid: false, invalidReason: 'invalid_payload', error: 'Missing payment or requirements' }, 400)
    const payer = payerOf(body.payment)
    const version = versionOf(raw, body.payment)
    if (version !== 2) {
      const error = `x402Version ${JSON.stringify(version)} is not supported`
      return c.json({ valid: false, error, isValid: false, invalidReason: 'invalid_x402_version', invalidMessage: error, ...(payer ? { payer } : {}) }, body.standard ? 200 : 400)
    }
    let result
    try {
      result = await verify(body.payment, body.requirements, {
        facilitator: config,
        ...(config.solana ? { solana: config.solana } : {}),
      })
    } catch (err) {
      result = { valid: false, reason: 'unexpected_verify_error', error: err instanceof Error ? err.message.split('\n')[0]! : String(err) }
    }
    return c.json(
      {
        ...result,
        isValid: result.valid,
        ...(result.valid ? {} : { invalidReason: result.reason ?? result.error ?? 'invalid_payload', ...(result.error ? { invalidMessage: result.error } : {}) }),
        ...(payer ? { payer } : {}),
      },
      result.valid || body.standard ? 200 : 400,
    )
  })

  app.post('/settle', async (c) => {
    const raw = await jsonBody(c)
    const body = raw && readBody(raw)
    if (!raw || !body) return c.json({ settled: false, success: false, errorReason: 'invalid_payload', error: 'Missing payment or requirements', transaction: '', network: '' }, 400)
    const payer = payerOf(body.payment)
    const network = String(body.requirements.network ?? '')
    const version = versionOf(raw, body.payment)
    if (version !== 2) {
      return c.json({ settled: false, success: false, errorReason: 'invalid_x402_version', error: `x402Version ${JSON.stringify(version)} is not supported`, transaction: '', network, ...(payer ? { payer } : {}) }, body.standard ? 200 : 400)
    }
    // settle() verifies first on every path, so there is no separate verify
    // pass here. Running one would consume a Solana signature before the settle
    // that is supposed to claim it.
    let result
    try {
      result = await settle(body.payment, body.requirements, {
        facilitator: config,
        ...(config.solana ? { solana: config.solana } : {}),
      })
    } catch (err) {
      result = { settled: false, reason: 'unexpected_settle_error', error: err instanceof Error ? err.message.split('\n')[0]! : String(err) }
    }
    return c.json(
      {
        ...result,
        success: result.settled,
        transaction: result.txHash ?? '',
        network,
        ...(result.settled ? {} : { errorReason: result.reason ?? result.error ?? 'unexpected_settle_error', ...(result.error ? { errorMessage: result.error } : {}) }),
        ...(payer ? { payer } : {}),
      },
      result.settled || body.standard ? 200 : 400,
    )
  })

  app.get('/balances', async (c) => {
    if (!config.settlerPrivateKey) {
      return c.json({ error: 'No settler private key configured' }, 400)
    }

    const account = privateKeyToAccount(config.settlerPrivateKey)
    const facilitatorAddress = account.address

    const balances = await Promise.all(
      CHAINS.map(async (chain) => {
        const rpc = config.rpcUrls?.[chain.caip2] ?? chain.rpc
        if (!rpc) {
          return { caip2: chain.caip2, error: 'No RPC URL configured' }
        }
        try {
          const client = createPublicClient({ chain: chain.viemChain, transport: http(rpc) })
          const token = chain.usdc ? settleableToken(chain, chain.usdc) : undefined
          const [eth, usdc] = await Promise.all([
            client.getBalance({ address: facilitatorAddress }),
            chain.usdc
              ? client.readContract({ address: chain.usdc, abi: ERC20_BALANCE_ABI, functionName: 'balanceOf', args: [facilitatorAddress] })
              : undefined,
          ])
          return {
            caip2: chain.caip2,
            eth: formatEther(eth),
            ...(usdc !== undefined && token ? { usdc: formatUnits(usdc, token.decimals) } : {}),
            lowGas: parseFloat(formatEther(eth)) < 0.001,
          }
        } catch (err) {
          return { caip2: chain.caip2, error: String(err) }
        }
      }),
    )

    return c.json({ facilitatorAddress, balances })
  })

  return app
}
