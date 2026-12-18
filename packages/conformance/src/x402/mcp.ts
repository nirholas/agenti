/** Reaches paid MCP tools the way transports-v2/mcp.md describes. */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { PaymentRequired, SettleResponse } from './buyer.js'
import type { CallOptions, CheckResult, Exchange, PaidTransport } from './types.js'

export const PAYMENT_META = 'x402/payment'
export const PAYMENT_RESPONSE_META = 'x402/payment-response'

export interface McpTool {
  name: string
  arguments?: Record<string, unknown>
}

export type McpTarget =
  | { url: string; headers?: Record<string, string> }
  | { command: string; args?: string[]; env?: Record<string, string> }

/** Connects an MCP client over Streamable HTTP or stdio. */
export async function connectMcp(target: McpTarget): Promise<Client> {
  const client = new Client({ name: 'agenti-conformance', version: '0.2.0' })
  if ('url' in target) {
    await client.connect(new StreamableHTTPClientTransport(new URL(target.url), target.headers ? { requestInit: { headers: target.headers } } : undefined))
  } else {
    await client.connect(new StdioClientTransport({
      command: target.command,
      ...(target.args ? { args: target.args } : {}),
      env: { ...(process.env as Record<string, string>), ...target.env },
      stderr: 'ignore',
    }))
  }
  return client
}

interface ToolResult {
  isError?: boolean
  content?: Array<{ type: string; text?: string }>
  structuredContent?: unknown
  _meta?: Record<string, unknown>
}

const isPaymentRequired = (v: unknown): v is PaymentRequired =>
  typeof v === 'object' && v !== null && 'x402Version' in v && Array.isArray((v as { accepts?: unknown }).accepts)

const INJECTED = { price: '0', amount: '1', maxAmountRequired: '1', priceUsd: '0.000001' }

/**
 * A transport over one connected client. The client stays open for the whole
 * run; `close` disconnects it.
 */
export function mcpTransport(client: Client, tools: McpTool[]): PaidTransport {
  if (tools.length === 0) throw new Error('Give at least one paid tool')

  const callTool = async (tool: McpTool, options: CallOptions): Promise<{ result?: ToolResult; error?: string; timedOut?: boolean }> => {
    const attach = options.attach
    const meta = attach ? { [PAYMENT_META]: attach.kind === 'raw' ? attach.value : attach.payload } : undefined
    try {
      const result = await client.callTool(
        { name: tool.name, arguments: { ...tool.arguments, ...(options.inject ? INJECTED : {}) }, ...(meta ? { _meta: meta } : {}) },
        undefined,
        { timeout: options.timeoutMs ?? 30_000 },
      )
      return { result: result as ToolResult }
    } catch (err) {
      const e = err as Error & { code?: number }
      const timedOut = e.code === -32001 || /timed? ?out/i.test(e.message)
      return { error: timedOut ? 'no answer' : `JSON-RPC error ${e.code ?? ''} ${e.message}`.trim(), timedOut }
    }
  }

  const call = async (offer: number, options: CallOptions = {}): Promise<Exchange> => {
    const tool = tools[offer]
    if (!tool) throw new Error(`No tool #${offer}`)
    const { result, error, timedOut } = await callTool(tool, options)
    if (!result) return { delivered: false, status: error ?? 'error', content: '', ...(timedOut ? { timedOut } : {}) }
    const content = (result.content ?? []).map((c) => c.text ?? '').join('\n')
    const ex: Exchange = { delivered: result.isError !== true, status: result.isError ? 'isError' : 'ok', content }
    if (isPaymentRequired(result.structuredContent)) ex.paymentRequired = result.structuredContent
    else {
      try {
        const parsed = JSON.parse(result.content?.[0]?.text ?? '') as unknown
        if (isPaymentRequired(parsed)) ex.paymentRequired = parsed
      } catch {
        // Not a PaymentRequired: an ordinary tool result or error text.
      }
      if (!ex.paymentRequired && result.isError) ex.paymentRequiredProblem = 'isError without a PaymentRequired in structuredContent or content[0].text'
    }
    const receipt = result._meta?.[PAYMENT_RESPONSE_META]
    if (receipt && typeof receipt === 'object') ex.paymentResponse = receipt as SettleResponse
    else ex.paymentResponseProblem = `no _meta["${PAYMENT_RESPONSE_META}"]`
    return ex
  }

  const shape = async (): Promise<CheckResult[]> => {
    const { result } = await callTool(tools[0]!, {})
    if (!result?.isError) return []
    const structured = result.structuredContent
    const text = result.content?.[0]?.text
    let same = false
    try {
      same = JSON.stringify(JSON.parse(text ?? '')) === JSON.stringify(structured)
    } catch {
      same = false
    }
    return [isPaymentRequired(structured) && same
      ? { id: 'M1', title: 'PaymentRequired in both structuredContent and content[0].text', status: 'pass', detail: 'identical' }
      : { id: 'M1', title: 'PaymentRequired in both structuredContent and content[0].text', status: 'warn', detail: isPaymentRequired(structured) ? 'content[0].text is not the same PaymentRequired as JSON' : 'structuredContent does not hold the PaymentRequired (mcp.md requires both)' }]
  }

  return {
    kind: 'mcp',
    offers: tools.map((t) => `tool ${t.name}`),
    call,
    malformed: () => [
      { label: 'a string', attach: { kind: 'raw', value: 'not a payment' } },
      { label: 'a number', attach: { kind: 'raw', value: 12345 } },
      { label: 'empty object', attach: { kind: 'raw', value: {} } },
      { label: 'fields missing', attach: { kind: 'raw', value: { x402Version: 2, accepted: { scheme: 'exact' }, payload: {} } } },
      { label: 'fields of the wrong type', attach: { kind: 'raw', value: { x402Version: '2', accepted: 5, payload: 'x' } } },
      { label: '17 KB string', attach: { kind: 'raw', value: 'A'.repeat(17 * 1024) } },
    ],
    alive: async () => {
      try {
        await client.listTools(undefined, { timeout: 10_000 })
        return true
      } catch {
        return false
      }
    },
    extraChecks: shape,
    close: () => client.close(),
  }
}
