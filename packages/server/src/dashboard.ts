import { createHash } from 'node:crypto'

const SCRIPT = `
const $ = (id) => document.getElementById(id)
const base64url = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
const counts = { pay: 0, send: 0, trade: 0 }
const spent = new Map()
let socket, retry

function row(cells) {
  const tr = document.createElement('tr')
  for (const cell of cells) { const td = document.createElement('td'); td.textContent = cell; tr.append(td) }
  return tr
}
function describe(e) {
  if (e.type === 'pay') return [e.url, e.amount + ' units on ' + e.network + (e.txHash ? '' : ', unconfirmed')]
  if (e.type === 'send') return ['to ' + e.to, e.amount + ' of ' + e.token + ' on ' + e.network]
  if (e.type === 'trade') return [e.side + ' ' + e.mint, e.sol + ' SOL']
  if (e.type === 'invoice') return ['for ' + e.address, e.amount + ' ' + e.token]
  if (e.type === 'balance') return [e.address, e.balances.length + ' balances']
  return [e.tool, e.message]
}
function addEvent(e) {
  if (e.type in counts) counts[e.type]++
  if (e.type === 'pay') {
    const total = spent.get(e.network) ?? { confirmed: 0n, unconfirmed: 0n }
    if (/^[0-9]+$/.test(e.amount)) total[e.txHash ? 'confirmed' : 'unconfirmed'] += BigInt(e.amount)
    spent.set(e.network, total)
    $('spent').replaceChildren(...[...spent].map(([network, t]) => row([network, t.confirmed.toString(), t.unconfirmed.toString()])))
  }
  $('payments').textContent = counts.pay
  $('transfers').textContent = counts.send
  $('trades').textContent = counts.trade
  $('events').prepend(row([new Date(e.ts).toLocaleTimeString(), e.type, ...describe(e)]))
  while ($('events').children.length > 200) $('events').lastChild.remove()
  $('empty').hidden = true
}
function reset() {
  counts.pay = counts.send = counts.trade = 0; spent.clear()
  $('events').replaceChildren(); $('spent').replaceChildren(); $('empty').hidden = false
}
function connect(token) {
  clearTimeout(retry)
  if (socket) { socket.onclose = null; socket.close() }
  let opened = false
  $('status').textContent = 'Connecting'
  socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/events', ['agenti.feed.v1', 'agenti.token.' + base64url(token)])
  socket.onopen = () => { opened = true; $('status').textContent = 'Live'; $('login').hidden = true; $('main').hidden = false }
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data)
    if (m.type === 'hello') { reset(); m.history.forEach(addEvent) }
    if (m.type === 'event') addEvent(m.event)
    if (m.type === 'balances') {
      $('balances').replaceChildren(...m.balances.map((b) => row([b.chain, b.token, b.amount])))
      $('updated').textContent = 'Updated ' + new Date(m.ts).toLocaleTimeString()
    }
    if (m.type === 'balance_error') $('updated').textContent = m.message + '. Showing the last known values.'
  }
  socket.onclose = () => {
    if (!opened && $('main').hidden) { $('status').textContent = 'Could not connect. Check the token.'; return }
    $('status').textContent = 'Disconnected, retrying'
    retry = setTimeout(() => connect(token), 3000)
  }
}
$('login').addEventListener('submit', (event) => { event.preventDefault(); const token = $('token').value; $('token').value = ''; connect(token) })
`

const STYLE = `
:root{color-scheme:light dark;--fg:light-dark(#16191b,#e8ecee);--bg:light-dark(#fff,#0b0d0e);--mut:light-dark(#545d63,#9aa5ab);--line:light-dark(#d9dee1,#262c30)}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif}
.wrap{max-width:1080px;margin:0 auto;padding:28px 20px}
h1{font-size:1.4rem;margin:0}h2{font-size:1rem;margin:28px 0 8px}
header{display:flex;flex-wrap:wrap;gap:4px 16px;align-items:baseline;justify-content:space-between}
.mut{color:var(--mut)}
dl{display:flex;flex-wrap:wrap;gap:32px;margin:24px 0 0}dt{color:var(--mut)}dd{margin:0;font-size:1.6rem;font-variant-numeric:tabular-nums}
.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse}
td,th{padding:7px 14px 7px 0;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
th{color:var(--mut);font-weight:500}
input,button{font:inherit;padding:8px 12px;border:1px solid var(--line);border-radius:6px;background:transparent;color:inherit}
form{display:flex;flex-wrap:wrap;gap:8px;margin-top:24px;align-items:end}label{display:grid;gap:4px;flex:1 1 260px}
`

const hash = (text: string): string => `'sha256-${createHash('sha256').update(text).digest('base64')}'`

/** Only this page's own script and style may run, and it may only talk to its own origin. */
export const DASHBOARD_CSP = `default-src 'none'; script-src ${hash(SCRIPT)}; style-src ${hash(STYLE)}; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`

export const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Agent spending</title>
<style>${STYLE}</style>
</head>
<body>
<div class="wrap">
<header><h1>Agent spending</h1><span id="status" class="mut" role="status">Not connected</span></header>
<form id="login"><label>Feed token<input id="token" type="password" autocomplete="off" required></label><button>Connect</button></form>
<main id="main" hidden>
<dl><div><dt>Payments</dt><dd id="payments">0</dd></div><div><dt>Transfers</dt><dd id="transfers">0</dd></div><div><dt>Trades</dt><dd id="trades">0</dd></div></dl>
<p class="mut">Counts cover the last 100 events before you connected, plus everything since.</p>
<h2>Balances</h2>
<div class="scroll"><table><thead><tr><th>Chain</th><th>Token</th><th>Amount</th></tr></thead><tbody id="balances"></tbody></table></div>
<p id="updated" class="mut">Waiting for balances</p>
<h2>Paid by network</h2>
<div class="scroll"><table><thead><tr><th>Network</th><th>Confirmed</th><th>Unconfirmed</th></tr></thead><tbody id="spent"></tbody></table></div>
<p class="mut">In the token's smallest unit. Confirmed payments came back with a transaction. Unconfirmed ones were offered to a seller that returned none, so they may not have been charged. Events do not name the token, so totals only make sense when the agent pays in one token per network.</p>
<h2>Activity</h2>
<div class="scroll"><table><thead><tr><th>Time</th><th>Type</th><th>What</th><th>Amount</th></tr></thead><tbody id="events"></tbody></table></div>
<p id="empty" class="mut">Nothing yet. Payments show up here as they happen.</p>
</main>
</div>
<script>${SCRIPT}</script>
</body>
</html>
`
