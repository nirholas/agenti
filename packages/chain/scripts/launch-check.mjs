// Read-only preflight against the real parent chain. Signs and sends nothing.
// usage: AGENTI_CHAIN_OWNER=0x.. AGENTI_CHAIN_BATCH_POSTER=0x.. AGENTI_CHAIN_VALIDATOR=0x.. AGENTI_CHAIN_DEPLOYER=0x.. pnpm launch:check [arbitrum-sepolia|arbitrum]
import { createPublicClient, http } from 'viem'
import { PARENTS, checkLaunch, simulateLaunch } from '../dist/index.js'

const parent = process.argv[2] ?? 'arbitrum-sepolia'
if (!Object.hasOwn(PARENTS, parent)) throw new Error(`Unknown parent chain ${parent}; use ${Object.keys(PARENTS).join(' or ')}`)
const need = (name) => {
  const value = process.env[name]
  if (!value) throw new Error(`Set ${name}`)
  return value
}
const roles = { owner: need('AGENTI_CHAIN_OWNER'), batchPoster: need('AGENTI_CHAIN_BATCH_POSTER'), validator: need('AGENTI_CHAIN_VALIDATOR') }
const client = createPublicClient({ chain: PARENTS[parent].chain, transport: http(process.env.PARENT_RPC_URL) })
const deployer = need('AGENTI_CHAIN_DEPLOYER')
const simulated = await simulateLaunch(parent, client, roles, deployer)
console.log(`ok   createRollup simulates on ${parent}: gas ${simulated.gas}, RollupCreator ${simulated.rollupCreator}`)
const checks = await checkLaunch(parent, client, roles, deployer)
for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'NEED'} ${c.name.padEnd(32)} ${c.detail}`)
process.exitCode = checks.every((c) => c.ok) ? 0 : 1
