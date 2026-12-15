import type { PluginManifest } from './types.js'
import { validateRegistry } from './validate.js'

export interface PageOptions {
  /** Absolute URL the page is served from. */
  canonicalUrl?: string
  /** Link prefix for a plugin's source. The plugin's directory name is appended. */
  sourceBase?: string
}

export interface GeneratedSite {
  /** Served at /plugins/ */
  'index.html': string
  /** The same data for agents. Served at /plugins/registry.json */
  'registry.json': string
}

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)
}

const CAPABILITY_LABEL: Record<string, string> = {
  'accept-payments': 'Accept payments',
  pay: 'Pay',
  payout: 'Pay out',
  swap: 'Swap',
  bridge: 'Bridge',
  shop: 'Shop',
  'funding-provider': 'Funds any payment',
}

function card(plugin: PluginManifest, sourceBase: string): string {
  const dir = plugin.package.split('/').pop() ?? plugin.name
  const config = plugin.config
    .map((c) => `<li><code>${esc(c.env)}</code> ${c.required ? '' : '<span class="opt">optional</span> '}${esc(c.description)}</li>`)
    .join('')
  const tools = plugin.tools
    .map((t) => `<li><code>${esc(t.name)}</code>${t.movesFunds ? ' <span class="funds">moves funds</span>' : ''} ${esc(t.description)}</li>`)
    .join('')
  return `<article id="${esc(plugin.name)}">
  <h2>${esc(plugin.title)}</h2>
  <p>${esc(plugin.description)}</p>
  <p class="tags">${plugin.capabilities.map((c) => `<span>${esc(CAPABILITY_LABEL[c] ?? c)}</span>`).join(' ')}</p>
  <p><code>${esc(plugin.package)}</code> ${esc(plugin.version)}</p>
  <details><summary>${plugin.tools.length} tools</summary><ul>${tools}</ul></details>
  <details><summary>Settings</summary><ul>${config}</ul></details>
  <details open><summary>Limits</summary><ul>${plugin.limits.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></details>
  <p class="links"><a href="${esc(sourceBase + dir)}">Source and docs</a> <a href="${esc(plugin.providerDocs)}" rel="noopener">Provider docs</a></p>
</article>`
}

/**
 * Renders the registry as a page and a JSON file. No scripts, no external
 * assets, no trackers. Throws when a manifest is invalid, so a broken entry
 * cannot be published.
 */
export function generateSite(plugins: readonly PluginManifest[], options: PageOptions = {}): GeneratedSite {
  const check = validateRegistry([...plugins])
  if (!check.ok) throw new Error(`Registry is invalid: ${check.problems.join('; ')}`)
  const canonical = options.canonicalUrl ?? 'https://agenti.cash/plugins/'
  const sourceBase = options.sourceBase ?? 'https://github.com/nirholas/agenti/tree/main/packages/'
  const description = `${plugins.length} official plugins for agenti: ${plugins.map((p) => p.title).join(', ')}.`

  return {
    'registry.json': JSON.stringify({ schemaVersion: 1, plugins }, null, 2) + '\n',
    'index.html': `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>agenti plugins</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(canonical)}">
<link rel="alternate" type="application/json" href="registry.json" title="Plugin registry">
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#0b0d0e);--fg:light-dark(#16191b,#e8ecee);--mut:light-dark(#545d63,#9aa5ab);--line:light-dark(#d9dee1,#262c30);--acc:light-dark(#00664f,#3ddbb0);--warn:light-dark(#8a4b00,#ffb454)}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,sans-serif}
main{max-width:1080px;margin:0 auto;padding:40px 20px 64px}
h1{font-size:2rem;margin:0 0 8px;text-wrap:balance}
.lead{color:var(--mut);max-width:64ch;margin:0 0 32px}
.grid{display:grid;gap:20px;grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr))}
article{border:1px solid var(--line);border-radius:8px;padding:20px;min-width:0}
h2{font-size:1.2rem;margin:0}
p{margin:8px 0}
ul{padding-left:18px;margin:8px 0}
li{margin:6px 0;overflow-wrap:anywhere}
code{font:0.88em ui-monospace,monospace}
.tags span{display:inline-block;border:1px solid var(--line);border-radius:4px;padding:1px 7px;font-size:.82rem;color:var(--mut)}
.funds{color:var(--warn);font-size:.82rem}
.opt{color:var(--mut);font-size:.82rem}
summary{cursor:pointer;color:var(--mut);padding:4px 0}
a{color:var(--acc)}
.links a{margin-right:14px}
</style>
</head>
<body>
<main>
<h1>agenti plugins</h1>
<p class="lead">Official plugins that connect an agent wallet to payment services. Tools marked "moves funds" run only when your own policy allows the call. The list is also available as <a href="registry.json">registry.json</a>.</p>
<div class="grid">
${plugins.map((p) => card(p, sourceBase)).join('\n')}
</div>
</main>
</body>
</html>
`,
  }
}
