import { join } from 'node:path'
import { ActivityLedger, createActivityRouter } from '@agenti/treasury/activity'

export const dynamic = 'force-dynamic'

/**
 * Read-only view of the activity ledger in AGENTI_DATA_DIR, the one the MCP server writes.
 * Every request needs AGENTI_DASHBOARD_TOKEN as a bearer token.
 */
export async function GET(request: Request): Promise<Response> {
  const dir = process.env['AGENTI_DATA_DIR']
  const token = process.env['AGENTI_DASHBOARD_TOKEN']
  if (!dir || !token || token.length < 16) {
    return Response.json({ error: 'Set AGENTI_DATA_DIR and AGENTI_DASHBOARD_TOKEN (16 characters or more) on the dashboard server' }, { status: 503 })
  }
  const url = new URL(request.url)
  url.pathname = url.pathname.replace(/^\/api\/activity/, '')
  const router = createActivityRouter(new ActivityLedger({ file: join(dir, 'activity.json') }), { token })
  return router.fetch(new Request(url, { headers: request.headers }))
}
