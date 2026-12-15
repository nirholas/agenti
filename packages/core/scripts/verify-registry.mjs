#!/usr/bin/env node
// Reads every entry of the chain registry back from its chain and fails on any
// difference: chain id, token decimals, symbol family, EIP-712 domain, and the
// EIP-3009 / EIP-2612 flags. Read-only, no keys.
//
//   pnpm --filter @agenti/core build && node packages/core/scripts/verify-registry.mjs [chain ...]
import { createPublicClient, domainSeparator, http, parseAbi, zeroAddress, zeroHash } from 'viem'
import { listChains, rpcUrlFor } from '../dist/index.js'

const abi = parseAbi([
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
  'function authorizationState(address,bytes32) view returns (bool)',
  'function nonces(address) view returns (uint256)',
])
const MISSING = Symbol('missing')
const only = process.argv.slice(2)

async function checkEvm(chain) {
  const client = createPublicClient({ transport: http(rpcUrlFor(chain), { timeout: 20_000, retryCount: 4, retryDelay: 800 }) })
  const problems = []
  const id = await client.getChainId()
  if (id !== chain.chainId) problems.push(`chain id ${id}, registry says ${chain.chainId}`)
  for (const token of chain.tokens) {
    const read = async (functionName, args = []) => {
      try {
        return await client.readContract({ address: token.address, abi, functionName, args })
      } catch (err) {
        if (/reverted|returned no data/i.test(err.message)) return MISSING
        throw err
      }
    }
    const [symbol, decimals, separator, auth, permit] = [
      await read('symbol'), await read('decimals'), await read('DOMAIN_SEPARATOR'),
      await read('authorizationState', [zeroAddress, zeroHash]), await read('nonces', [zeroAddress]),
    ]
    const say = (text) => problems.push(`${token.symbol} ${token.address}: ${text}`)
    const normalized = symbol === MISSING ? '' : String(symbol).replace('₮', 'T').toUpperCase()
    if (!normalized.startsWith(token.symbol)) say(`symbol is ${String(symbol)}`)
    if (decimals !== token.decimals) say(`decimals ${String(decimals)}, registry says ${token.decimals}`)
    if ((auth !== MISSING) !== (token.eip3009 === true)) say(`EIP-3009 support is ${auth !== MISSING}`)
    if ((permit !== MISSING) !== (token.eip2612 === true)) say(`EIP-2612 support is ${permit !== MISSING}`)
    if (token.domain && separator !== domainSeparator({ domain: { ...token.domain, chainId: chain.chainId, verifyingContract: token.address } })) {
      say(`domain ${token.domain.name} v${token.domain.version} does not match DOMAIN_SEPARATOR`)
    }
  }
  return problems
}

async function checkSolana(chain) {
  const problems = []
  for (const token of chain.tokens) {
    const res = await fetch(rpcUrlFor(chain), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [token.address, { encoding: 'jsonParsed' }] }),
    })
    const info = (await res.json()).result?.value?.data?.parsed
    if (info?.type !== 'mint') problems.push(`${token.symbol} ${token.address}: not a mint`)
    else if (info.info.decimals !== token.decimals) problems.push(`${token.symbol}: decimals ${info.info.decimals}`)
  }
  return problems
}

let failed = 0
await Promise.all(listChains().filter((c) => only.length === 0 || only.includes(c.key)).map(async (chain) => {
  try {
    const problems = chain.kind === 'evm' ? await checkEvm(chain) : await checkSolana(chain)
    if (problems.length) failed++
    console.log(`${problems.length ? 'FAIL' : 'ok  '} ${chain.key} (${chain.tokens.map((t) => t.symbol).join(', ')})${problems.map((p) => `\n       ${p}`).join('')}`)
  } catch (err) {
    failed++
    console.log(`ERR  ${chain.key}: ${err.shortMessage ?? err.message}`)
  }
}))
process.exit(failed ? 1 : 0)
