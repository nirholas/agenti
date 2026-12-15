# @agenti/plugins-registry

The plugin interface for agenti, the list of official plugins, and the generator for the page at `agenti.cash/plugins`.

```bash
npm install @agenti/plugins-registry
```

## Use a plugin

Every plugin has the same shape: a manifest, a list of tools with zod schemas, and `call()`.

```ts
import { configFromEnv, stripeManifest, toolJsonSchema } from '@agenti/plugins-registry'
import { stripePlugin } from '@agenti/plugin-stripe'

const stripe = stripePlugin(configFromEnv(stripeManifest) as { secretKey: string })

await stripe.call('stripe_get_balance', {})

await stripe.call(
  'stripe_create_payout',
  { amountMinor: '5000', currency: 'usd', idempotencyKey: 'payout-2026-12-15' },
  { authorize: async ({ tool, input }) => { await askTheOperator(tool, input) } },
)
```

- `call()` validates the input first, then asks `authorize`, then runs the tool.
- A tool that moves funds is refused when there is no `authorize` function. Throw from it to refuse the call. This is the place for a budget, a policy or a human approval.
- Amounts are whole numbers in the smallest unit, sent as strings. Floats are rejected.
- `toolJsonSchema(plugin, name)` gives the JSON Schema an MCP or function-calling host needs.

Calling a plugin's `client` or `provider` directly skips `authorize`. The plugin's own limits still apply.

## Write a plugin

```ts
import { definePlugin, tool } from '@agenti/plugins-registry'
import type { PluginManifest } from '@agenti/plugins-registry'
import { z } from 'zod'

const manifest: PluginManifest = {
  name: 'echo',
  package: 'agenti-plugin-echo',
  version: '1.0.0',
  title: 'Echo',
  description: 'Returns what it is given.',
  capabilities: ['shop'],
  config: [],
  tools: [{ name: 'echo_say', description: 'Echo a message.', movesFunds: false }],
  limits: [],
  providerDocs: 'https://example.com/docs',
}

export const echo = definePlugin(manifest, [
  tool({ name: 'echo_say', input: z.object({ text: z.string() }).strict(), execute: async ({ text }) => text }),
])
```

`definePlugin` throws when the tools and the manifest differ, so `movesFunds` can be trusted only as far as you trust the plugin's author. `validateManifest(value)` and `validateRegistry(list)` check manifests without running plugin code.

## Generate the page

```bash
pnpm --filter @agenti/plugins-registry generate
```

This writes `site/index.html` and `site/registry.json`. The page has no scripts and loads nothing from other sites.
