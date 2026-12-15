import { z } from 'zod'
import type { AgentiPlugin, CallOptions, PluginManifest, PluginTool } from './types.js'
import { assertManifest } from './validate.js'

export class PluginError extends Error {
  constructor(
    readonly plugin: string,
    message: string,
    readonly code: 'config' | 'input' | 'unauthorized' | 'provider' | 'limit' | 'unknown-tool' = 'provider',
  ) {
    super(`${plugin}: ${message}`)
    this.name = 'PluginError'
  }
}

/** Types a tool's `execute` from its schema. */
export function tool<S extends z.ZodType>(definition: PluginTool<S>): PluginTool {
  return definition as unknown as PluginTool
}

/**
 * Builds a plugin from its manifest and its tools, and refuses to build one
 * whose tools differ from what the manifest declares. That is what lets a host
 * trust `movesFunds` in the manifest without reading the code.
 */
export function definePlugin(manifest: PluginManifest, tools: PluginTool[]): AgentiPlugin {
  assertManifest(manifest)
  const declared = manifest.tools.map((t) => t.name).sort()
  const actual = tools.map((t) => t.name).sort()
  if (declared.join() !== actual.join()) {
    throw new PluginError(
      manifest.name,
      `tools do not match the manifest. Declared: ${declared.join(', ')}. Implemented: ${actual.join(', ')}`,
      'config',
    )
  }
  const byName = new Map(tools.map((t) => [t.name, t]))
  const movesFunds = new Map(manifest.tools.map((t) => [t.name, t.movesFunds]))

  return {
    manifest,
    name: manifest.name,
    version: manifest.version,
    capabilities: manifest.capabilities,
    tools,
    async call(name: string, rawInput: unknown, options: CallOptions = {}) {
      const found = byName.get(name)
      if (!found) throw new PluginError(manifest.name, `unknown tool ${name}`, 'unknown-tool')
      const parsed = found.input.safeParse(rawInput ?? {})
      if (!parsed.success) {
        const problems = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')
        throw new PluginError(manifest.name, `invalid input for ${name}: ${problems}`, 'input')
      }
      if (movesFunds.get(name)) {
        if (!options.authorize) {
          throw new PluginError(manifest.name, `${name} moves funds and no authorizer was given, so it was refused`, 'unauthorized')
        }
        await options.authorize({ plugin: manifest.name, tool: name, input: parsed.data })
      }
      return found.execute(parsed.data)
    },
  }
}

/** JSON Schema of a tool's input, for MCP and function-calling hosts. */
export function toolJsonSchema(plugin: AgentiPlugin, name: string): Record<string, unknown> {
  const found = plugin.tools.find((t) => t.name === name)
  if (!found) throw new PluginError(plugin.name, `unknown tool ${name}`, 'unknown-tool')
  return z.toJSONSchema(found.input, { io: 'input' }) as Record<string, unknown>
}

/**
 * Reads a plugin's config from the environment. Throws one error naming every
 * missing variable. Values are never included in the message.
 */
export function configFromEnv(
  manifest: PluginManifest,
  env: Record<string, string | undefined> = process.env,
): Record<string, string> {
  const out: Record<string, string> = {}
  const missing: string[] = []
  for (const field of manifest.config) {
    const value = env[field.env]?.trim()
    if (value) out[field.key] = value
    else if (field.required) missing.push(field.env)
  }
  if (missing.length > 0) {
    throw new PluginError(manifest.name, `set ${missing.join(', ')} in the environment`, 'config')
  }
  return out
}

/**
 * An integer amount in the smallest unit (cents, satoshis, wei), as a decimal
 * string on the wire and a bigint in code. Never a float.
 */
export const atomicAmount = z
  .string()
  .regex(/^[0-9]{1,78}$/, 'must be a whole number in the smallest unit, as a string')
  .transform((value) => BigInt(value))
  .refine((value) => value > 0n, 'must be greater than zero')

/** Turns bigints into strings so a tool result survives JSON.stringify. */
export function toJsonValue(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString()
  if (Array.isArray(value)) return value.map(toJsonValue)
  if (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toJsonValue(v)]))
  }
  return value
}

/** Parses a cap given as config. Accepts a bigint or a whole-number string. */
export function parseLimit(plugin: string, key: string, value: bigint | string | undefined): bigint | undefined {
  if (value === undefined) return undefined
  if (typeof value === 'bigint') {
    if (value > 0n) return value
  } else if (/^[0-9]+$/.test(value) && BigInt(value) > 0n) return BigInt(value)
  throw new PluginError(plugin, `${key} must be a whole number above zero, in the smallest unit`, 'config')
}
