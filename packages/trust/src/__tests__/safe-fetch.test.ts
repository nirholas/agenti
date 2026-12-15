import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assertSafeUrl, isPublicAddress, safeFetch, safeFetchJson } from '../safe-fetch.js'

let server: Server
let origin: string

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === '/json') return void res.end('{"ok":true}')
    if (req.url === '/big') return void res.end('x'.repeat(10_000))
    if (req.url === '/loop') return void res.writeHead(302, { location: '/loop' }).end()
    if (req.url === '/slow') return
    res.writeHead(404).end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => {
  server.closeAllConnections()
  server.close()
})

describe('safeFetch', () => {
  it('knows which addresses are public', () => {
    for (const bad of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.0.1', '100.64.0.1', '0.0.0.0', '::1', '::ffff:127.0.0.1', 'fe80::1', 'fd00::1', '64:ff9b::7f00:1', '2002:7f00:1::', 'nope']) {
      expect(isPublicAddress(bad), bad).toBe(false)
    }
    for (const good of ['1.1.1.1', '8.8.8.8', '2606:4700:4700::1111']) expect(isPublicAddress(good), good).toBe(true)
  })

  it('refuses URLs that could reach the local network', () => {
    for (const bad of ['http://example.com', 'file:///etc/passwd', 'https://127.0.0.1/', 'https://[::1]/', 'https://2130706433/', 'https://0x7f.1/', 'https://u:p@example.com/', 'not a url']) {
      expect(() => assertSafeUrl(bad), bad).toThrow()
    }
  })

  it('checks the address a name resolves to, not just the name', async () => {
    await expect(safeFetch('https://localhost/')).rejects.toThrow(/not a public address/)
  })

  it('limits size, time and redirects', async () => {
    expect((await safeFetchJson(`${origin}/json`, { allowPrivate: true })).json).toEqual({ ok: true })
    await expect(safeFetch(`${origin}/big`, { allowPrivate: true, maxBytes: 100 })).rejects.toThrow(/more than 100 bytes/)
    await expect(safeFetch(`${origin}/loop`, { allowPrivate: true })).rejects.toThrow(/Too many redirects/)
    await expect(safeFetch(`${origin}/slow`, { allowPrivate: true, timeoutMs: 100 })).rejects.toThrow()
    await expect(safeFetchJson(`${origin}/none`, { allowPrivate: true })).rejects.toThrow(/404/)
  })
})
