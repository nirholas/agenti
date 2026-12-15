import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildBruno, buildPostman, loadDocument } from './collections.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const document = loadDocument(readFileSync(join(root, '../api/openapi.yaml'), 'utf8'))

writeFileSync(join(root, 'agenti.postman_collection.json'), buildPostman(document))

// Everything in bruno/ is generated, so a renamed operation must not leave its old file behind.
const bruno = join(root, 'bruno')
rmSync(bruno, { recursive: true, force: true })
const files = buildBruno(document)
for (const [path, content] of Object.entries(files)) {
  mkdirSync(dirname(join(bruno, path)), { recursive: true })
  writeFileSync(join(bruno, path), content)
}
console.log(`Wrote agenti.postman_collection.json and ${Object.keys(files).length} Bruno files`)
