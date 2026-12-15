import { z } from 'zod'
import type { PluginManifest } from './types.js'

const capability = z.enum(['accept-payments', 'pay', 'payout', 'swap', 'bridge', 'shop', 'funding-provider'])

export const manifestSchema = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/, 'lowercase letters, digits and dashes'),
    package: z.string().regex(/^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/, 'must be an npm package name'),
    version: z.string().regex(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/, 'must be a semantic version'),
    title: z.string().min(1).max(60),
    description: z.string().min(1).max(300),
    capabilities: z.array(capability).min(1),
    config: z.array(
      z
        .object({
          key: z.string().regex(/^[a-z][A-Za-z0-9]*$/),
          env: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
          required: z.boolean(),
          secret: z.boolean(),
          description: z.string().min(1),
        })
        .strict(),
    ),
    tools: z
      .array(
        z
          .object({
            name: z.string().regex(/^[a-z][a-z0-9_]{2,63}$/),
            description: z.string().min(1).max(400),
            movesFunds: z.boolean(),
          })
          .strict(),
      )
      .min(1),
    limits: z.array(z.string().min(1)),
    providerDocs: z.url({ protocol: /^https$/ }),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    const seen = new Set<string>()
    manifest.tools.forEach((t, i) => {
      if (!t.name.startsWith(manifest.name.replaceAll('-', '_') + '_')) {
        ctx.addIssue({ code: 'custom', path: ['tools', i, 'name'], message: `must start with "${manifest.name.replaceAll('-', '_')}_"` })
      }
      if (seen.has(t.name)) ctx.addIssue({ code: 'custom', path: ['tools', i, 'name'], message: 'duplicate tool name' })
      seen.add(t.name)
    })
  })

export type ManifestCheck = { ok: true; manifest: PluginManifest } | { ok: false; problems: string[] }

export function validateManifest(value: unknown): ManifestCheck {
  const parsed = manifestSchema.safeParse(value)
  if (parsed.success) return { ok: true, manifest: parsed.data as PluginManifest }
  return { ok: false, problems: parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`) }
}

export function assertManifest(value: unknown): asserts value is PluginManifest {
  const result = validateManifest(value)
  if (!result.ok) throw new Error(`Invalid plugin manifest: ${result.problems.join('; ')}`)
}

/** Checks a list of manifests as a registry: each one valid, and no name or tool shared between two. */
export function validateRegistry(values: unknown[]): { ok: boolean; problems: string[] } {
  const problems: string[] = []
  const names = new Map<string, string>()
  values.forEach((value, index) => {
    const result = validateManifest(value)
    if (!result.ok) {
      problems.push(...result.problems.map((p) => `[${index}] ${p}`))
      return
    }
    for (const key of [`plugin ${result.manifest.name}`, `package ${result.manifest.package}`, ...result.manifest.tools.map((t) => `tool ${t.name}`)]) {
      const owner = names.get(key)
      if (owner) problems.push(`${key} is declared by both ${owner} and ${result.manifest.name}`)
      else names.set(key, result.manifest.name)
    }
  })
  return { ok: problems.length === 0, problems }
}
