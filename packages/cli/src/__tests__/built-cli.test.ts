import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const tsup = path.join(pkgDir, 'node_modules/.bin/tsup')

// The published CLI is the bundled dist, not the TypeScript source, so the
// generate command has to work from a fresh build in a directory that has no
// access to src/.
describe('bundled agenti CLI', () => {
  let work: string
  beforeAll(() => {
    work = fs.mkdtempSync(path.join(pkgDir, '.cli-test-'))
    execFileSync(
      tsup,
      ['src/index.ts', '--format', 'esm', '--no-dts', '--platform', 'node', '--out-dir', path.join(work, 'dist')],
      { cwd: pkgDir, stdio: 'pipe' }
    )
    fs.writeFileSync(
      path.join(work, 'abi.json'),
      JSON.stringify([
        {
          type: 'function',
          name: 'totalSupply',
          stateMutability: 'view',
          inputs: [],
          outputs: [{ name: '', type: 'uint256' }],
        },
      ])
    )
  }, 120_000)
  afterAll(() => fs.rmSync(work, { recursive: true, force: true }))

  it('generates a server.ts from an ABI file', () => {
    const out = path.join(work, 'out')
    execFileSync('node', [path.join(work, 'dist/index.js'), 'generate', path.join(work, 'abi.json'), '--chain', 'base', '--out', out], {
      stdio: 'pipe',
    })
    const server = fs.readFileSync(path.join(out, 'server.ts'), 'utf8')
    expect(server).toContain('totalSupply')
    expect(server).not.toContain('{{')

    // ts-node is not a dependency of the generated project, so the start
    // script must not need it. Node strips the types itself.
    const manifest = JSON.parse(fs.readFileSync(path.join(out, 'package.json'), 'utf8'))
    expect(manifest.scripts.start).toBe('node server.ts')
    expect(manifest.dependencies['ts-node']).toBeUndefined()
  }, 60_000)
})
