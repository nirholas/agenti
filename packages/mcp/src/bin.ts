#!/usr/bin/env node
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { agenti } from '@agenti/sdk'
import { createServer, paymentWallets } from './server.js'
import { serverBudgetFromEnv } from './budget.js'
import { loadPlugins } from './plugins.js'

// One budget for the life of the process: the HTTP transport builds a server per request.
const budget = serverBudgetFromEnv()

const plugins = await loadPlugins(() => {
  const { evm, solana } = paymentWallets(undefined)
  if (!evm && !solana) return undefined
  return agenti({
    ...(evm ? { evm: { privateKey: evm.privateKey } } : {}),
    ...(solana ? { solana: { privateKey: solana.privateKey } } : {}),
  }).wallet
})

const approverToken = process.env['AGENTI_APPROVER_TOKEN']
if (approverToken) {
  if (!budget) throw new Error('AGENTI_APPROVER_TOKEN needs AGENTI_BUDGET')
  const { serve } = await import('@hono/node-server')
  const { createApprovalServer } = await import('@agenti/treasury')
  const port = Number(process.env['AGENTI_APPROVAL_PORT'] ?? '3403')
  // Loopback and plain HTTP: put a TLS proxy in front to approve from another machine.
  const app = createApprovalServer({ queue: budget.approvals, approvers: { operator: approverToken }, agents: {}, secureCookies: false })
  serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
    process.stderr.write(`agenti payment approvals on http://127.0.0.1:${port}\n`)
  })
}

const useHttp =
  process.argv.includes('--http') || process.env['MCP_TRANSPORT'] === 'http'

if (useHttp) {
  const { createServer: createHttpServer } = await import('node:http')
  const { StreamableHTTPServerTransport } = await import(
    '@modelcontextprotocol/sdk/server/streamableHttp.js'
  )

  const PORT = parseInt(process.env['PORT'] ?? '3000', 10)

  const httpServer = createHttpServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/mcp') {
      res.writeHead(req.url === '/health' ? 200 : 404).end(
        req.url === '/health' ? 'ok' : 'Not Found'
      )
      return
    }

    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown

    // Omitting sessionIdGenerator selects the SDK's stateless mode. Passing it
    // explicitly as undefined is rejected under exactOptionalPropertyTypes.
    const transport = new StreamableHTTPServerTransport({})
    const server = createServer({ budget, plugins })
    // The SDK's transport classes declare `onclose` as `(() => void) | undefined`,
    // which its own Transport interface rejects under exactOptionalPropertyTypes.
    // The runtime shape is correct; this narrows to the interface it implements.
    await server.connect(transport as Transport)
    await transport.handleRequest(req, res, body)
  })

  httpServer.listen(PORT, () => {
    process.stderr.write(`agenti MCP HTTP server on http://localhost:${PORT}/mcp\n`)
  })
} else {
  const { StdioServerTransport } = await import(
    '@modelcontextprotocol/sdk/server/stdio.js'
  )
  const server = createServer({ budget, plugins })
  const transport = new StdioServerTransport()
  await server.connect(transport as Transport)
}
