import { MCP_SERVER_TEMPLATE } from '../templates/mcp-server.js'
import type { AbiItem, AbiParameter, ParsedFunction } from './parser.js'
import { parseFunctions, solidityTypeToZod, toSnakeCase, toPascalCase } from './parser.js'

const VIEM_CHAINS: Record<string, { import: string; name: string; rpc: string }> = {
  mainnet: { import: 'mainnet', name: 'mainnet', rpc: 'https://eth.llamarpc.com' },
  eth: { import: 'mainnet', name: 'mainnet', rpc: 'https://eth.llamarpc.com' },
  base: { import: 'base', name: 'base', rpc: 'https://mainnet.base.org' },
  arbitrum: { import: 'arbitrum', name: 'arbitrum', rpc: 'https://arb1.arbitrum.io/rpc' },
  optimism: { import: 'optimism', name: 'optimism', rpc: 'https://mainnet.optimism.io' },
  polygon: { import: 'polygon', name: 'polygon', rpc: 'https://polygon-rpc.com' },
  bsc: { import: 'bsc', name: 'bsc', rpc: 'https://bsc-dataseed.binance.org' },
  avalanche: { import: 'avalanche', name: 'avalanche', rpc: 'https://api.avax.network/ext/bc/C/rpc' },
}

export interface GeneratorOptions {
  contractAddress: string
  contractName?: string
  chain?: string
  rpc?: string
}

export function generateMcpServer(abi: AbiItem[], options: GeneratorOptions): string {
  const chain = options.chain ?? 'mainnet'
  const chainConfig = VIEM_CHAINS[chain] ?? VIEM_CHAINS['mainnet']!
  const rpc = options.rpc ?? chainConfig.rpc
  const contractName = options.contractName ?? deriveContractName(options.contractAddress)

  const functions = parseFunctions(abi)
  const overloads = new Map<string, number>()
  for (const fn of functions) overloads.set(fn.name, (overloads.get(fn.name) ?? 0) + 1)
  const toolsCode = functions
    .map((fn) => generateTool(fn, contractName, (overloads.get(fn.name) ?? 0) > 1))
    .join('\n\n')

  return MCP_SERVER_TEMPLATE
    .replace(/{{CONTRACT_ADDRESS}}/g, () => options.contractAddress)
    .replace(/{{CHAIN}}/g, () => chain)
    .replace(/{{DEFAULT_RPC}}/g, () => rpc)
    .replace(/{{VIEM_CHAIN_IMPORT}}/g, () => chainConfig!.import)
    .replace(/{{VIEM_CHAIN_NAME}}/g, () => chainConfig!.name)
    .replace(/{{CONTRACT_NAME}}/g, () => contractName)
    .replace(/{{ABI_JSON}}/g, () => JSON.stringify(abi, null, 2))
    .replace(/{{TOOLS}}/g, () => toolsCode)
}

function generateTool(fn: ParsedFunction, contractName: string, overloaded: boolean): string {
  const toolName = overloaded ? `${toSnakeCase(fn.name)}_${overloadSuffix(fn.inputs)}` : toSnakeCase(fn.name)
  const description = buildDescription(fn, contractName)
  const schemaEntries = buildSchemaEntries(fn)
  const paramsDestructure = fn.inputs.length
    ? `{ ${fn.inputs.map((p, i) => p.name || `arg${i}`).join(', ')} }`
    : '_args'

  const body =
    fn.kind === 'read' ? buildReadBody(fn) : buildWriteBody(fn)

  const schemaBlock =
    fn.inputs.length === 0 && fn.kind === 'read'
      ? '{}'
      : `{\n${schemaEntries}\n  }`

  return `server.tool(
  '${toolName}',
  '${description}',
  ${schemaBlock},
  async (${paramsDestructure}) => {
${body}
  }
)`
}

/** MCP tool names must be unique, so overloads are told apart by their parameter types. */
function overloadSuffix(inputs: AbiParameter[]): string {
  if (inputs.length === 0) return 'no_args'
  return inputs
    .map((p) => p.type.replace(/\[\]/g, '_array').replace(/\[(\d+)\]/g, '_$1').replace(/[^a-zA-Z0-9_]/g, '_'))
    .join('_')
}

function buildDescription(fn: ParsedFunction, contractName: string): string {
  const base = `${contractName}.${fn.name}()`
  if (fn.kind === 'read') return `${base} — read-only, no gas required`
  if (fn.kind === 'payable') return `${base} — payable write function, sends ETH with transaction`
  return `${base} — write function, modifies on-chain state`
}

function buildSchemaEntries(fn: ParsedFunction): string {
  const lines: string[] = []

  fn.inputs.forEach((p, i) => {
    const name = p.name ?? `arg${i}`
    const schema = solidityTypeToZod(p.type, p.components)
    lines.push(`    ${name}: ${schema}.describe('${p.type} ${name}'),`)
  })

  if (fn.kind === 'payable') {
    lines.push(`    value_wei: z.string().optional().describe('ETH value in wei to send'),`)
  }

  if (fn.kind !== 'read') {
    lines.push(`    simulate: z.boolean().optional().describe('Simulate without broadcasting (default true)'),`)
  }

  return lines.join('\n')
}

function buildReadBody(fn: ParsedFunction): string {
  const args = buildCallArgs(fn.inputs)
  return `    const result = await publicClient.readContract({
      address: CONTRACT_ADDRESS,
      abi: ABI,
      functionName: '${fn.name}',
      args: [${args}],
    })
    return { content: [{ type: 'text', text: JSON.stringify(result, bigintReplacer, 2) }] }`
}

function buildWriteBody(fn: ParsedFunction): string {
  const args = buildCallArgs(fn.inputs)
  const valueParam = fn.kind === 'payable' ? '\n      value: BigInt(value_wei ?? \'0\'),' : ''
  return `    if (!walletClient) {
      return { content: [{ type: 'text', text: 'Error: PRIVATE_KEY env var not set' }] }
    }
    if (simulate !== false) {
      const simResult = await publicClient.simulateContract({
        address: CONTRACT_ADDRESS,
        abi: ABI,
        functionName: '${fn.name}',
        args: [${args}],
        account: walletClient.account,${valueParam}
      })
      return { content: [{ type: 'text', text: JSON.stringify({ simulated: true, request: simResult.request }, bigintReplacer, 2) }] }
    }
    const hash = await walletClient.writeContract({
      address: CONTRACT_ADDRESS,
      abi: ABI,
      functionName: '${fn.name}',
      args: [${args}],${valueParam}
    })
    const receipt = await publicClient.waitForTransactionReceipt({ hash })
    return { content: [{ type: 'text', text: JSON.stringify({ hash, status: receipt.status, gasUsed: receipt.gasUsed }, bigintReplacer, 2) }] }`
}

function buildCallArgs(inputs: AbiParameter[]): string {
  return inputs.map((p, i) => p.name || `arg${i}`).join(', ')
}

function deriveContractName(address: string): string {
  return `Contract_${address.slice(2, 8)}`
}

