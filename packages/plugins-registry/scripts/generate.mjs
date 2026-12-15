// Writes the plugin page and registry.json to packages/plugins-registry/site.
import { mkdir, writeFile } from 'node:fs/promises'
import { generateSite, PLUGINS } from '../dist/index.js'

const out = new URL('../site/', import.meta.url)
await mkdir(out, { recursive: true })
for (const [name, content] of Object.entries(generateSite(PLUGINS))) {
  await writeFile(new URL(name, out), content)
}
console.log(`Wrote ${PLUGINS.length} plugins to ${out.pathname}`)
