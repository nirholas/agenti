#!/usr/bin/env node
import { serve } from '@hono/node-server'
import { CHAINS, createFacilitator } from './index.js'

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  if (i !== -1 && process.argv[i + 1]) return process.argv[i + 1]
  const inline = process.argv.find((a) => a.startsWith(`--${name}=`))
  return inline?.split('=').slice(1).join('=')
}

const port = Number(flag('port') ?? process.env['PORT'] ?? 3402)
const settlerPrivateKey = process.env['FACILITATOR_PRIVATE_KEY'] as `0x${string}` | undefined

const rpcUrls: Record<string, string> = {}
for (const chain of CHAINS) if (chain.rpc) rpcUrls[chain.caip2] = chain.rpc

// Off unless set: the most this facilitator will spend on one payer's approval gas.
const maxGasWei = process.env['FACILITATOR_SPONSOR_APPROVAL_WEI']
// The chains whose gas wallet is funded, e.g. "eip155:8453,eip155:42161". Default: all.
const networks = process.env['FACILITATOR_NETWORKS']?.split(',').map((n) => n.trim()).filter(Boolean)

const app = createFacilitator({
  ...(settlerPrivateKey ? { settlerPrivateKey } : {}),
  rpcUrls,
  ...(maxGasWei ? { sponsorApprovals: { maxGasWei } } : {}),
  ...(networks?.length ? { networks } : {}),
  ...(process.env['FACILITATOR_SIMULATE'] === 'false' ? { simulate: false } : {}),
})

serve({ fetch: app.fetch, port }, () => {
  console.log(`agenti-facilitator listening on http://localhost:${port}`)
  if (!settlerPrivateKey) {
    console.warn('FACILITATOR_PRIVATE_KEY not set — POST /settle and GET /balances disabled')
  }
})
