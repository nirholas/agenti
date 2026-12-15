import type { AgentiWallet } from '@agenti/core'
import { PLUGINS, configFromEnv, toJsonValue } from '@agenti/plugins-registry'
import type { AgentiPlugin, PluginManifest } from '@agenti/plugins-registry'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { z } from 'zod'

/**
 * Plugins for the MCP server.
 *
 * AGENTI_PLUGINS            comma-separated plugin names, for example "stripe,lightning". Bitrefill also loads when
 *                           BITREFILL_API_KEY is set.
 * AGENTI_PLUGIN_FUND_TOOLS  comma-separated plugin tools that may move money, for example "lightning_pay_invoice".
 *                           Every other fund-moving plugin tool is registered but refuses to run.
 */

const listOf = (value: string | undefined): string[] => (value ?? '').split(',').map((v) => v.trim()).filter(Boolean)

export interface LoadedPlugins {
  plugins: AgentiPlugin[]
  /** Fund-moving plugin tools the operator allows. */
  fundTools: ReadonlySet<string>
}

async function build(manifest: PluginManifest, env: NodeJS.ProcessEnv, wallet: () => AgentiWallet | undefined): Promise<AgentiPlugin> {
  const { evmPrivateKey: _evm, solanaPrivateKey: _solana, ...config } = configFromEnv(manifest, env)
  switch (manifest.name) {
    case 'stripe':
      return (await import('@agenti/plugin-stripe')).stripePlugin(config as never)
    case 'bitrefill':
      return (await import('@agenti/plugin-bitrefill')).bitrefillPlugin(config as never)
    case 'paypal':
      return (await import('@agenti/plugin-paypal')).paypalPlugin(config as never)
    case 'lightning':
      return (await import('@agenti/plugin-lightning')).lightningPlugin(config as never)
    case 'uniswap': {
      const signer = wallet()
      return (await import('@agenti/plugin-uniswap')).uniswapPlugin(signer ? { wallet: signer } : {})
    }
    case 'bridge': {
      const signer = wallet()
      const { lifiApiKey } = config
      return (await import('@agenti/plugin-bridge')).bridgePlugin({ ...(signer ? { wallet: signer } : {}), ...(lifiApiKey ? { apiKey: lifiApiKey } : {}) })
    }
    default:
      throw new Error(`Plugin ${manifest.name} has no MCP loader`)
  }
}

/** Load the plugins named in the environment. A plugin that cannot start stops the server with the reason. */
export async function loadPlugins(wallet: () => AgentiWallet | undefined, env: NodeJS.ProcessEnv = process.env): Promise<LoadedPlugins> {
  const names = new Set(listOf(env['AGENTI_PLUGINS']))
  if (env['BITREFILL_API_KEY']) names.add('bitrefill')
  const manifests = [...names].map((name) => {
    const manifest = PLUGINS.find((p) => p.name === name)
    if (!manifest) throw new Error(`AGENTI_PLUGINS: unknown plugin "${name}". Available: ${PLUGINS.map((p) => p.name).join(', ')}`)
    return manifest
  })
  const moving = new Set(manifests.flatMap((m) => m.tools.filter((t) => t.movesFunds).map((t) => t.name)))
  const fundTools = new Set(listOf(env['AGENTI_PLUGIN_FUND_TOOLS']))
  for (const name of fundTools) {
    if (!moving.has(name)) throw new Error(`AGENTI_PLUGIN_FUND_TOOLS: "${name}" is not a fund-moving tool of a loaded plugin`)
  }
  return { plugins: await Promise.all(manifests.map((m) => build(m, env, wallet))), fundTools }
}

export function registerPluginTools(server: McpServer, { plugins, fundTools }: LoadedPlugins): void {
  for (const plugin of plugins) {
    for (const { name, description, movesFunds } of plugin.manifest.tools) {
      const input = plugin.tools.find((t) => t.name === name)?.input as z.ZodObject | undefined
      if (!input) throw new Error(`${plugin.name}: ${name} has no input schema`)
      server.registerTool(
        name,
        { description: movesFunds ? `${description} This can move real money.` : description, inputSchema: input.shape },
        async (args: unknown) => {
          // The MCP SDK has already turned amount strings into bigints; the plugin validates the original form again.
          const result = await plugin.call(name, toJsonValue(args), {
            authorize: ({ tool }) => {
              if (fundTools.has(tool)) return
              throw new Error(`${tool} moves money and the server operator has not allowed it (AGENTI_PLUGIN_FUND_TOOLS)`)
            },
          })
          return { content: [{ type: 'text' as const, text: JSON.stringify(toJsonValue(result), null, 2) }] }
        },
      )
    }
  }
}
