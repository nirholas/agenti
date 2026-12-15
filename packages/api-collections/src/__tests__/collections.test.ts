import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createFacilitator } from '../../../facilitator/src/server.js'
import { createSimStudioBridge } from '../../../simstudio/src/server.js'
import { buildBruno, buildPostman, listRequests, loadDocument } from '../collections.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const document = loadDocument(readFileSync(join(root, '../api/openapi.yaml'), 'utf8'))

function filesIn(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? filesIn(path) : [path]
  })
}

function served(app: { routes: { method: string; path: string }[] }): string[] {
  return app.routes.filter((r) => r.method !== 'ALL').map((r) => `${r.method} ${r.path}`)
}

describe('openapi.yaml', () => {
  it('lists exactly the routes the servers answer', () => {
    const documented = Object.entries(document.paths).flatMap(([path, operations]) =>
      Object.keys(operations).map((method) => `${method.toUpperCase()} ${path}`),
    )
    // The MCP server is a plain node:http handler for POST /mcp, so it has no route table to read.
    const real = new Set([...served(createFacilitator()), ...served(createSimStudioBridge()), 'POST /mcp'])
    expect(documented.sort()).toEqual([...real].sort())
  })
})

describe('generated collections', () => {
  const regenerate = 'the spec changed: run `pnpm --filter @agenti/api-collections generate`'

  it('match the document (Postman)', () => {
    expect(readFileSync(join(root, 'agenti.postman_collection.json'), 'utf8'), regenerate).toBe(buildPostman(document))
  })

  it('match the document (Bruno), with no leftover files', () => {
    const bruno = join(root, 'bruno')
    const onDisk = Object.fromEntries(filesIn(bruno).map((f) => [relative(bruno, f), readFileSync(f, 'utf8')]))
    expect(onDisk, regenerate).toEqual(buildBruno(document))
  })

  it('define every variable they use and ship no secret values', () => {
    const { variable } = JSON.parse(buildPostman(document)) as { variable: { key: string; value: string; type: string }[] }
    const names = new Set(variable.map((v) => v.key))
    const used = JSON.stringify(listRequests(document)).matchAll(/\{\{(\w+)\}\}/g)
    for (const [, name] of used) expect(names).toContain(name)
    for (const v of variable) if (v.type === 'secret') expect(v.value).toBe('')
  })

  it('send JSON bodies that parse', () => {
    for (const request of listRequests(document)) if (request.body) expect(() => JSON.parse(request.body!)).not.toThrow()
  })
})
