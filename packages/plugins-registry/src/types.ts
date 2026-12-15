import type { z } from 'zod'

/** What a plugin can do, in words a caller can filter on. */
export type Capability =
  | 'accept-payments'
  | 'pay'
  | 'payout'
  | 'swap'
  | 'bridge'
  | 'shop'
  | 'funding-provider'

export interface ConfigField {
  /** Key in the plugin's config object. */
  key: string
  /** Environment variable `configFromEnv()` reads it from. */
  env: string
  required: boolean
  /** True for anything that must never reach a model, a log or a page. */
  secret: boolean
  description: string
}

export interface ToolManifest {
  /** snake_case and prefixed with the plugin name, so tools from several plugins never collide. */
  name: string
  description: string
  /** True when a call can move money or commit to moving it. These calls need an authorizer. */
  movesFunds: boolean
}

/** Static description of a plugin. Holds no secrets and needs no network. */
export interface PluginManifest {
  name: string
  package: string
  version: string
  title: string
  description: string
  capabilities: Capability[]
  config: ConfigField[]
  tools: ToolManifest[]
  /** What the plugin does not do, or what it needs from outside, in plain words. */
  limits: string[]
  /** Documentation of the provider behind the plugin. */
  providerDocs: string
}

export interface PluginTool<S extends z.ZodType = z.ZodType> {
  name: string
  input: S
  execute(input: z.output<S>): Promise<unknown>
}

/** Passed to the authorizer before a fund-moving tool runs. */
export interface ToolIntent {
  plugin: string
  tool: string
  /** Validated input, as the tool will receive it. */
  input: unknown
}

/** Return to allow the call. Throw to refuse it. */
export type Authorizer = (intent: ToolIntent) => void | Promise<void>

export interface CallOptions {
  /**
   * Required for tools that move funds. This is where a spending policy, a
   * budget or a human approval plugs in. Without one the call is refused.
   */
  authorize?: Authorizer
}

export interface AgentiPlugin {
  readonly manifest: PluginManifest
  readonly name: string
  readonly version: string
  readonly capabilities: readonly Capability[]
  readonly tools: readonly PluginTool[]
  /** Validates `input` against the tool's schema, authorizes, then runs it. */
  call(tool: string, input: unknown, options?: CallOptions): Promise<unknown>
}
