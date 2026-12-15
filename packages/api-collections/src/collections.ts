import { parse } from 'yaml'

/**
 * Turns the OpenAPI document into Postman v2.1 and Bruno collections.
 *
 * Output depends only on the document, with no timestamps or random ids, so the
 * drift test can compare it byte for byte.
 */

interface Parameter { name: string; in: string; schema?: { default?: unknown } }
interface Operation {
  tags?: string[]
  operationId: string
  summary: string
  description?: string
  servers?: { url: string; description?: string }[]
  parameters?: Parameter[]
  requestBody?: { $ref?: string; content?: Record<string, { example?: unknown }> }
}
interface Document {
  info: { title: string; description: string }
  servers: { url: string; description: string }[]
  paths: Record<string, Record<string, Operation>>
  components: { requestBodies: Record<string, { content: Record<string, { example?: unknown }> }> }
}

export interface RequestSpec {
  folder: string
  name: string
  method: string
  /** Uses {{variables}}. */
  url: string
  headers: [string, string][]
  body?: string
  docs: string
  /** Script run on the response. Postman and Bruno differ only in how they read it and save variables. */
  script?: 'readChallenge'
}

/** Server description in the document, and the variable that holds its address. */
const SERVER_VARIABLES: Record<string, string> = {
  Facilitator: 'facilitatorUrl',
  'MCP server': 'mcpUrl',
  'Sim Studio bridge': 'simstudioUrl',
}

/** Everything a user may fill in. Keys and signatures start empty and are marked secret. */
const INPUTS: { name: string; secret?: true }[] = [
  { name: 'paidUrl' },
  { name: 'paymentHeader', secret: true },
  { name: 'paymentSignature', secret: true },
  { name: 'evmAddress' },
  { name: 'solanaAddress' },
  { name: 'mint' },
  { name: 'evmPrivateKey', secret: true },
  { name: 'solanaPrivateKey', secret: true },
]

const X402_FOLDER = 'Pay an x402 API'

/** 402, sign, retry. Signing happens in the agenti CLI, so no wallet key is ever typed into a collection. */
const X402_FLOW: RequestSpec[] = [
  {
    folder: X402_FOLDER,
    name: '1. Ask for the price (402)',
    method: 'GET',
    url: '{{paidUrl}}',
    headers: [],
    script: 'readChallenge',
    docs:
      'Set paidUrl to any x402 API. The server answers 402 and its terms are in the PAYMENT-REQUIRED header. ' +
      'The script decodes them and prints them to the console.\n\n' +
      'Next, sign a payment in your terminal:\n\n' +
      '    agenti pay <paidUrl> --max 0.10 --print-header\n\n' +
      'It shows the price, asks you to confirm, and prints "PAYMENT-SIGNATURE: <value>" without sending anything. ' +
      'Copy the value into the paymentHeader variable. Your key stays in the CLI and never enters this collection.',
  },
  {
    folder: X402_FOLDER,
    name: '2. Retry with the payment',
    method: 'GET',
    url: '{{paidUrl}}',
    headers: [['PAYMENT-SIGNATURE', '{{paymentHeader}}']],
    docs:
      'This spends real money. A signed payment works once and expires after about a minute, so sign again if you get ' +
      'another 402. The receipt is in the PAYMENT-RESPONSE header. Servers that use x402 version 1 read X-PAYMENT ' +
      'instead: use the header name the CLI printed.',
  },
]

export function loadDocument(yaml: string): Document {
  return parse(yaml) as Document
}

function bodyExample(document: Document, operation: Operation): unknown {
  const body = operation.requestBody
  if (!body) return undefined
  const resolved = body.$ref ? document.components.requestBodies[body.$ref.split('/').at(-1)!] : body
  const example = resolved?.content?.['application/json']?.example
  if (example === undefined) throw new Error(`${operation.operationId} has a request body without an example`)
  return example
}

export function listRequests(document: Document): RequestSpec[] {
  const requests = [...X402_FLOW]
  for (const [path, operations] of Object.entries(document.paths)) {
    for (const [method, operation] of Object.entries(operations)) {
      const servers = operation.servers ?? document.servers
      const example = bodyExample(document, operation)
      for (const server of servers) {
        const variable = SERVER_VARIABLES[server.description ?? '']
        if (!variable) throw new Error(`No variable for the server "${server.description}"`)
        requests.push({
          folder: servers.length > 1 ? server.description! : operation.tags![0]!,
          name: operation.summary,
          method: method.toUpperCase(),
          url: `{{${variable}}}${path}`,
          headers: [
            ...(operation.parameters ?? [])
              .filter((p) => p.in === 'header')
              .map((p): [string, string] => [p.name, String(p.schema?.default ?? '')]),
            ...(example === undefined ? [] : [['Content-Type', 'application/json'] as [string, string]]),
          ],
          ...(example === undefined ? {} : { body: JSON.stringify(example, null, 2) }),
          docs: (operation.description ?? '').trim(),
        })
      }
    }
  }
  // One folder per server: /health lists all three, the other operations are tagged with theirs.
  const folders: Record<string, string> = { 'MCP server': 'MCP', 'Sim Studio bridge': 'Sim Studio' }
  return requests.map((request) => ({ ...request, folder: folders[request.folder] ?? request.folder }))
}

function variables(document: Document): { name: string; value: string; secret?: true }[] {
  const servers = new Map(document.servers.map((s) => [s.description, s.url]))
  for (const operations of Object.values(document.paths)) {
    for (const operation of Object.values(operations)) {
      for (const server of operation.servers ?? []) servers.set(server.description!, server.url)
    }
  }
  return [
    ...[...servers].map(([description, value]) => ({ name: SERVER_VARIABLES[description]!, value })),
    ...INPUTS.map((input) => ({ value: '', ...input })),
  ]
}

const READ_CHALLENGE = (header: string, log: string): string[] => [
  `const header = ${header}`,
  'if (header) {',
  `  ${log}(JSON.stringify(JSON.parse(Buffer.from(header, 'base64').toString('utf8')), null, 2))`,
  '} else {',
  `  ${log}('No PAYMENT-REQUIRED header. Version 1 servers put the terms in the response body.')`,
  '}',
]

export function buildPostman(document: Document): string {
  const requests = listRequests(document)
  const folders = [...new Set(requests.map((r) => r.folder))]
  const collection = {
    info: {
      name: 'agenti',
      description: document.info.description.trim(),
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    item: folders.map((folder) => ({
      name: folder,
      item: requests
        .filter((r) => r.folder === folder)
        .map((r) => ({
          name: r.name,
          ...(r.script
            ? {
                event: [
                  {
                    listen: 'test',
                    script: {
                      type: 'text/javascript',
                      exec: READ_CHALLENGE("pm.response.headers.get('PAYMENT-REQUIRED')", 'console.log'),
                    },
                  },
                ],
              }
            : {}),
          request: {
            method: r.method,
            header: r.headers.map(([key, value]) => ({ key, value })),
            ...(r.body === undefined
              ? {}
              : { body: { mode: 'raw', raw: r.body, options: { raw: { language: 'json' } } } }),
            url: r.url,
            ...(r.docs ? { description: r.docs } : {}),
          },
        })),
    })),
    variable: variables(document).map(({ name, value, secret }) => ({ key: name, value, type: secret ? 'secret' : 'string' })),
  }
  return JSON.stringify(collection, null, 2) + '\n'
}

const indent = (text: string): string => text.split('\n').map((line) => (line ? `  ${line}` : '')).join('\n')

const slug = (text: string): string => text.replace(/[^A-Za-z0-9 .-]/g, '').trim()

function bru(request: RequestSpec, sequence: number): string {
  const method = request.method.toLowerCase()
  const blocks = [
    `meta {\n  name: ${slug(request.name)}\n  type: http\n  seq: ${sequence}\n}`,
    `${method} {\n  url: ${request.url}\n  body: ${request.body === undefined ? 'none' : 'json'}\n  auth: none\n}`,
  ]
  if (request.headers.length) blocks.push(`headers {\n${request.headers.map(([k, v]) => `  ${k}: ${v}`).join('\n')}\n}`)
  if (request.body !== undefined) blocks.push(`body:json {\n${indent(request.body)}\n}`)
  if (request.script) {
    blocks.push(`script:post-response {\n${indent(READ_CHALLENGE("res.getHeader('payment-required')", 'console.log').join('\n'))}\n}`)
  }
  if (request.docs) blocks.push(`docs {\n${indent(request.docs)}\n}`)
  return blocks.join('\n\n') + '\n'
}

/** Bruno files keyed by their path inside the collection. */
export function buildBruno(document: Document): Record<string, string> {
  const files: Record<string, string> = {
    'bruno.json': JSON.stringify({ version: '1', name: 'agenti', type: 'collection', ignore: ['node_modules', '.git'] }, null, 2) + '\n',
  }
  const vars = variables(document)
  files['environments/local.bru'] =
    `vars {\n${vars.filter((v) => !v.secret).map((v) => `  ${v.name}: ${v.value}`).join('\n')}\n}\n` +
    `vars:secret [\n${vars.filter((v) => v.secret).map((v) => `  ${v.name}`).join(',\n')}\n]\n`
  const sequence = new Map<string, number>()
  for (const request of listRequests(document)) {
    const next = (sequence.get(request.folder) ?? 0) + 1
    sequence.set(request.folder, next)
    const path = `${slug(request.folder)}/${slug(request.name)}.bru`
    if (files[path]) throw new Error(`Two requests share the name ${path}`)
    files[path] = bru(request, next)
  }
  return files
}
