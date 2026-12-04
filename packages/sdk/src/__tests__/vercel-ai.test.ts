import { describe, it, expect, vi, afterEach } from 'vitest'
import { asSchema } from 'ai'
import { agentiTools } from '../frameworks/vercel-ai.js'

// Key from the official hyperliquid-python-sdk signing tests. It holds no funds.
const KEY = '0x0123456789012345678901234567890123456789012345678901234567890123' as const

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('agentiTools for the Vercel AI SDK 5', () => {
  // AI SDK 5 reads a tool's arguments from `inputSchema`. A tool that still
  // declares the AI SDK 4 `parameters` field reaches the model with an empty
  // schema, so the model is never told that `agentiPay` takes a URL.
  it('advertises each tool input through inputSchema', () => {
    const tools = agentiTools({ evm: { privateKey: KEY } })

    const pay = asSchema(tools.agentiPay.inputSchema).jsonSchema
    expect(Object.keys(pay.properties ?? {}).sort()).toEqual(['body', 'method', 'url'])
    expect(pay.required).toContain('url')

    const receive = asSchema(tools.agentiReceive.inputSchema).jsonSchema
    expect(Object.keys(receive.properties ?? {}).sort()).toEqual(['amount', 'chain', 'token'])

    const balance = asSchema(tools.agentiBalance.inputSchema).jsonSchema
    expect(balance.type).toBe('object')

    for (const name of ['agentiPay', 'agentiBalance', 'agentiReceive']) {
      expect(tools[name]).not.toHaveProperty('parameters')
    }
  })

  it('creates an invoice for the wallet behind the tools', async () => {
    const tools = agentiTools({ evm: { privateKey: KEY } })
    const invoice = await tools.agentiReceive.execute(
      { amount: 5, token: 'USDC', chain: 'base' },
      { toolCallId: 'call-1', messages: [] },
    )
    expect(invoice).toMatchObject({
      address: '0x14791697260E4c9A71f18484C9f997B308e59325',
      amount: '5',
      token: 'USDC',
      chain: 'base',
    })
  })

  it('passes a free response straight through agentiPay with the body unchanged', async () => {
    const seen: Array<{ url: string; method?: string; body?: unknown }> = []
    vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(url), method: init?.method, body: init?.body })
      return new Response('{"ok":true}', { status: 200 })
    })

    const tools = agentiTools({ evm: { privateKey: KEY } })
    const result = await tools.agentiPay.execute(
      { url: 'https://api.example.com/echo', method: 'POST', body: '{"q":"sol"}' },
      { toolCallId: 'call-2', messages: [] },
    )

    expect(result).toEqual({ status: 200, body: '{"ok":true}' })
    expect(seen[0]).toMatchObject({ url: 'https://api.example.com/echo', method: 'POST', body: '{"q":"sol"}' })
  })
})
