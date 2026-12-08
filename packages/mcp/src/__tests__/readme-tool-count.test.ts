import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createServer } from '../server.js'

describe('README tool count', () => {
  it('states the number of tools the server really registers', async () => {
    const server = createServer()
    const client = new Client({ name: 'readme-count', version: '1.0.0' })
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    await Promise.all([server.connect(serverSide), client.connect(clientSide)])
    const { tools } = await client.listTools()
    await client.close()

    const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8')
    const claimed = /(\d+) tools/.exec(readme)
    expect(claimed, 'README must state "<n> tools" near the top').not.toBeNull()
    expect(Number(claimed![1])).toBe(tools.length)
  })
})
