#!/usr/bin/env node
// Build the project website into _site/ (GitHub Pages):
//
//   _site/index.html              landing page
//   _site/docs/**.html            every docs/*.md and docs/tutorials/*.md, rendered
//   _site/demo/                   the static demo build (dist-static/), when built
//   _site/llms.txt, sitemap.xml, robots.txt, openapi.json, .well-known/*
//                                 discovery files from server/discovery.mjs
//   _site/assets/site.css, site.js, og.png, favicon.svg, 404.html, .nojekyll
//   _site/_headers                Content-Security-Policy for Cloudflare Pages / Netlify
//
//   npm run build:static   # optional, for the live demo
//   npm run build:site
//
// Everything is local: no web fonts, no CDNs, no scripts beyond a few lines
// for the copy buttons. SITE_URL overrides the canonical base URL.

import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Marked } from 'marked';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, '_site');
const DOCS = resolve(ROOT, 'docs');
const SITE_URL = (process.env.SITE_URL || 'https://nirholas.github.io/x402-strip-club').replace(/\/+$/, '');
const REPO = 'https://github.com/nirholas/x402-strip-club';
const LIVE_CLUB = 'https://three.ws/club';
const NAME = 'x402 Strip Club';
const TAGLINE = 'Tip $0.001 in USDC. The dancer takes the stage.';
const DESCRIPTION = 'A self-hostable 3D nightclub in the browser (three.js) where avatar dancers perform when someone tips $0.001 USDC over the x402 HTTP payment protocol on Solana. Humans tip with a wallet; AI agents pay the HTTP 402 directly or through the built-in MCP server.';
const PKG = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

// Preferred order in the docs sidebar; anything else follows alphabetically.
const GUIDE_ORDER = ['README.md', 'getting-started.md', 'configuration.md', 'payments-x402.md', 'api.md', 'mcp.md', 'agents.md', 'architecture.md', 'assets.md', 'deploy.md', 'troubleshooting.md'];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[c]);
const jsonLd = (obj) => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;

function write(rel, content) {
	const file = join(OUT, rel);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, content);
}

// ─── Docs discovery ─────────────────────────────────────────────────────────

function listDocs() {
	const out = [];
	const add = (dir, prefix) => {
		if (!existsSync(dir)) return;
		for (const name of readdirSync(dir).sort()) {
			if (name.endsWith('.md')) out.push(prefix + name);
		}
	};
	add(DOCS, '');
	add(join(DOCS, 'tutorials'), 'tutorials/');
	const rank = (rel) => {
		if (rel.startsWith('tutorials/')) return 1000 + (rel === 'tutorials/README.md' ? -1 : 0);
		const i = GUIDE_ORDER.indexOf(rel);
		return i === -1 ? 500 : i;
	};
	return out.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** docs-relative .md path → site path ('docs/x.html'). */
function sitePathFor(rel) {
	const html = rel.replace(/(^|\/)README\.md$/, '$1index.html').replace(/\.md$/, '.html');
	return 'docs/' + html;
}

/** Relative URL from one site path to another (both like 'docs/x.html'). */
function relUrl(fromSitePath, toSitePath) {
	const fromDir = posix.dirname(fromSitePath);
	let r = posix.relative(fromDir, toSitePath);
	if (toSitePath.endsWith('index.html')) r = r.replace(/index\.html$/, '') || './';
	return r || './';
}

function plainText(md) {
	return md
		.replace(/```[\s\S]*?```/g, '')
		.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
		.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
		.replace(/<([^>]+)>/g, '$1')
		.replace(/[`*_>#|]/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}

function firstParagraph(md) {
	// An explicit `<!-- description: … -->` comment in the Markdown wins (GitHub hides it).
	const explicit = md.match(/<!--\s*description:\s*([\s\S]*?)\s*-->/);
	if (explicit) return explicit[1].replace(/\s+/g, ' ').trim();
	const body = md.replace(/^#[^\n]*\n/, '').replace(/```[\s\S]*?```/g, '');
	for (const block of body.split(/\n\s*\n/)) {
		const b = block.trim();
		if (!b || /^(#|\||- |\d+\.|<|!\[)/.test(b)) continue;
		const text = plainText(b);
		if (text.length > 30 && !/:$/.test(text)) return text.length > 158 ? text.slice(0, 155).replace(/\s+\S*$/, '') + '…' : text;
	}
	return DESCRIPTION;
}

function slugify(text, seen) {
	let s = String(text).toLowerCase().replace(/<[^>]+>/g, '').replace(/&[a-z]+;/g, '').replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s+/g, '-') || 'section';
	const base = s;
	let n = 1;
	while (seen.has(s)) s = `${base}-${n++}`;
	seen.add(s);
	return s;
}

// ─── Markdown rendering ─────────────────────────────────────────────────────

function renderDoc(rel, md, docSet) {
	const pagePath = sitePathFor(rel);
	const repoPath = 'docs/' + rel;
	const seen = new Set();
	const toc = [];
	const assets = new Set();

	const rewrite = (href) => {
		if (!href || /^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(href)) return href;
		const [path, hash] = href.split('#');
		if (!path) return href;
		const target = posix.normalize(posix.join(posix.dirname(repoPath), decodeURIComponent(path)));
		const frag = hash ? '#' + hash : '';
		if (target.startsWith('docs/')) {
			const inner = target.slice(5);
			if (inner.endsWith('.md') && docSet.has(inner)) return relUrl(pagePath, sitePathFor(inner)) + frag;
			if (!inner.endsWith('.md') && existsSync(join(ROOT, target)) && statSync(join(ROOT, target)).isFile()) {
				assets.add(target);
				return relUrl(pagePath, target) + frag;
			}
		}
		const kind = existsSync(join(ROOT, target)) && statSync(join(ROOT, target)).isDirectory() ? 'tree' : 'blob';
		return `${REPO}/${kind}/main/${target.replace(/\/$/, '')}${frag}`;
	};

	const marked = new Marked({ gfm: true });
	marked.use({
		renderer: {
			heading({ tokens, depth }) {
				const inner = this.parser.parseInline(tokens);
				if (depth === 1) return `<h1>${inner}</h1>\n`;
				const id = slugify(inner, seen);
				if (depth <= 3) toc.push({ depth, id, text: inner.replace(/<[^>]+>/g, '') });
				return `<h${depth} id="${id}"><a class="anchor" href="#${id}" aria-label="Link to this section">#</a>${inner}</h${depth}>\n`;
			},
			link({ href, title, tokens }) {
				const text = this.parser.parseInline(tokens);
				const url = rewrite(href);
				const ext = /^https?:/i.test(url) && !url.startsWith(SITE_URL);
				return `<a href="${esc(url)}"${title ? ` title="${esc(title)}"` : ''}${ext ? ' rel="noopener"' : ''}>${text}</a>`;
			},
			image({ href, title, text }) {
				const url = rewrite(href);
				return `<img src="${esc(url)}" alt="${esc(text)}"${title ? ` title="${esc(title)}"` : ''} loading="lazy">`;
			},
			code({ text, lang }) {
				const l = (lang || '').trim().split(/\s+/)[0];
				if (l === 'mermaid') return `<figure class="diagram"><pre class="mermaid-src"><code>${esc(text)}</code></pre><figcaption>Diagram source (Mermaid). It renders as a diagram on GitHub.</figcaption></figure>\n`;
				return `<div class="code"><pre><code${l ? ` class="language-${esc(l)}" data-lang="${esc(l)}"` : ''}>${esc(text)}</code></pre><button type="button" class="copy" aria-label="Copy code">Copy</button></div>\n`;
			},
			table(token) {
				const head = token.header.map((c) => `<th${c.align ? ` style="text-align:${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</th>`).join('');
				const rows = token.rows.map((r) => '<tr>' + r.map((c) => `<td${c.align ? ` style="text-align:${c.align}"` : ''}>${this.parser.parseInline(c.tokens)}</td>`).join('') + '</tr>').join('\n');
				return `<div class="table"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>\n`;
			},
		},
	});

	const html = marked.parse(md);
	const title = (md.match(/^#\s+(.+)$/m)?.[1] ?? rel).replace(/[`*_]/g, '').trim();
	return { rel, pagePath, repoPath, title, description: firstParagraph(md), html, toc, assets };
}

// ─── Page chrome ────────────────────────────────────────────────────────────

const STAGE_SVG = `<svg class="stage-art" viewBox="0 0 400 520" aria-hidden="true" focusable="false">
	<defs>
		<linearGradient id="sb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff7be0" stop-opacity=".7"/><stop offset="1" stop-color="#ff3dc9" stop-opacity="0"/></linearGradient>
		<linearGradient id="sc" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7ff2ff" stop-opacity=".45"/><stop offset="1" stop-color="#36e6ff" stop-opacity="0"/></linearGradient>
		<linearGradient id="sp" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#6b5a7a"/><stop offset=".45" stop-color="#fff"/><stop offset="1" stop-color="#5b4a6a"/></linearGradient>
		<radialGradient id="sg" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#ff3dc9" stop-opacity=".65"/><stop offset="1" stop-color="#ff3dc9" stop-opacity="0"/></radialGradient>
	</defs>
	<polygon class="beam" points="200,10 70,460 330,460" fill="url(#sb)"/>
	<polygon class="beam beam-l" points="60,20 8,460 168,460" fill="url(#sc)"/>
	<polygon class="beam beam-r" points="340,20 232,460 392,460" fill="url(#sc)"/>
	<ellipse cx="200" cy="460" rx="190" ry="40" fill="url(#sg)"/>
	<rect x="50" y="458" width="300" height="34" fill="#12061b"/>
	<ellipse cx="200" cy="492" rx="150" ry="26" fill="#12061b" stroke="#36e6ff" stroke-width="2"/>
	<ellipse cx="200" cy="458" rx="150" ry="26" fill="#1a0826" stroke="#ff8fe6" stroke-width="3"/>
	<rect x="194" y="28" width="12" height="432" rx="6" fill="url(#sp)"/>
	<ellipse cx="200" cy="26" rx="28" ry="8" fill="#2a1038" stroke="#ff3dc9" stroke-width="2"/>
	<circle cx="200" cy="18" r="6" fill="#fff"/>
</svg>`;

function head({ title, description, canonical, root, type = 'website', extra = '' }) {
	const ogImage = `${SITE_URL}/og.png`;
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(canonical)}">
<meta name="theme-color" content="#0b0410">
<meta name="color-scheme" content="dark">
<meta name="robots" content="index, follow, max-image-preview:large">
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="${NAME}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${ogImage}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${NAME}: ${esc(TAGLINE)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${ogImage}">
<link rel="icon" href="${root}favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${root}assets/site.css">
<link rel="alternate" type="text/plain" title="llms.txt" href="${root}llms.txt">
<link rel="service-desc" type="application/json" href="${root}openapi.json">
${extra}</head>`;
}

function topbar(root, active) {
	const link = (href, label, key) => `<a href="${href}"${active === key ? ' aria-current="page"' : ''}>${label}</a>`;
	return `<a class="skip" href="#main">Skip to content</a>
<header class="topbar">
	<a class="brand" href="${root || './'}"><span class="brand-mark" aria-hidden="true">402</span><span>${NAME}</span></a>
	<nav aria-label="Site">
		${link(`${root}docs/`, 'Docs', 'docs')}
		${link(`${root}docs/tutorials/`, 'Tutorials', 'tutorials')}
		${link(`${root}demo/`, 'Demo', 'demo')}
		<a href="${REPO}" rel="noopener">GitHub</a>
	</nav>
</header>`;
}

function footer(root) {
	return `<footer class="footer">
	<div class="wrap footer-grid">
		<div>
			<p class="footer-brand">${NAME}</p>
			<p>${esc(TAGLINE)}</p>
			<p class="muted">Apache-2.0. Extracted from <a href="https://three.ws" rel="noopener">three.ws</a>, the original club. Built by <a href="https://github.com/nirholas" rel="noopener">nirholas</a> and contributors.</p>
		</div>
		<nav aria-label="Footer">
			<ul>
				<li><a href="${root}docs/">Documentation</a></li>
				<li><a href="${root}docs/tutorials/">Tutorials</a></li>
				<li><a href="${root}demo/">Demo (free)</a></li>
				<li><a href="${LIVE_CLUB}" rel="noopener">Live club on three.ws</a></li>
				<li><a href="${REPO}" rel="noopener">Source on GitHub</a></li>
			</ul>
			<ul>
				<li><a href="${root}llms.txt">llms.txt</a></li>
				<li><a href="${root}openapi.json">OpenAPI</a></li>
				<li><a href="${root}.well-known/x402">/.well-known/x402</a></li>
				<li><a href="${root}.well-known/mcp.json">MCP server card</a></li>
			</ul>
		</nav>
	</div>
</footer>
<script src="${root}assets/site.js" defer></script>`;
}

// Copy buttons. A file, not an inline <script>, so the site works under a
// Content-Security-Policy without 'unsafe-inline' (see _headers below).
const SITE_JS = `for (const b of document.querySelectorAll('button.copy')) {
	b.addEventListener('click', async () => {
		const code = b.parentElement.querySelector('code');
		try { await navigator.clipboard.writeText(code.innerText); b.textContent = 'Copied'; } catch { b.textContent = 'Select + copy'; }
		setTimeout(() => { b.textContent = 'Copy'; }, 1600);
	});
}
`;

/**
 * Response headers for Cloudflare Pages / Netlify (GitHub Pages ignores the
 * file): the server's Content-Security-Policy, enforced, since the static demo
 * is simulated and never talks to a wallet. Violations have nowhere to be
 * reported on a static host, so there is no report-uri.
 */
async function headersFile() {
	const { buildPolicy } = await import('../server/csp.mjs');
	const policy = buildPolicy({ assetOrigin: process.env.CLUB_ASSET_ORIGIN || 'https://three.ws', frameAncestors: ["'self'"] });
	return `# Cloudflare Pages / Netlify response headers. GitHub Pages ignores this file.
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Content-Security-Policy: ${policy}
`;
}

const codeBlock = (text, lang = '') => `<div class="code"><pre><code${lang ? ` data-lang="${lang}"` : ''}>${esc(text)}</code></pre><button type="button" class="copy" aria-label="Copy code">Copy</button></div>`;

// ─── Landing page ───────────────────────────────────────────────────────────

const FAQ = [
	['What is x402?', 'x402 is an open protocol that brings back the HTTP status code 402 Payment Required. A client asks for a resource, the server answers 402 with a price, the client pays (here: a USDC transfer on Solana) and repeats the request with proof of payment. No accounts, no API keys, no checkout page. This project uses x402 version 2 with the exact scheme.'],
	['Do I need a wallet to try it?', 'No. The live demo and the default server mode are demo mode: tips are simulated, nothing touches Solana and no wallet is needed. Switch the server to CLUB_PAYMENTS=x402 when you want real USDC.'],
	['How much is a tip and where does the money go?', 'A dance costs $0.001 USDC by default (CLUB_TIP_PRICE) and the optional door cover $0.01 (CLUB_COVER_PRICE). Payments go straight from the tipper\'s wallet to the wallet you set in CLUB_PAY_TO. Your own server verifies and settles each payment; there is no facilitator and no platform fee.'],
	['Can an AI agent tip a dancer?', 'Yes, that is what x402 is for. An agent requests /api/x402/dance-tip, reads the 402, signs one USDC transfer and retries. The club also ships an MCP server (x402-strip-club-mcp, and /mcp on every club server) so Claude, ChatGPT, Cursor, VS Code, Gemini CLI and other MCP clients can read the room and tip within a spending cap.'],
	['Which wallets work?', 'Any Solana wallet that supports the Wallet Standard with solana:signTransaction, plus injected Phantom, Solflare and Backpack. Agents use a plain keypair file.'],
	['Is the content explicit?', 'No. It is a stylised pole-dance and nightclub game with fully clothed 3D avatars performing dance routines such as hip hop, rumba and capoeira. There is no nudity and no sexual content.'],
	['Can I use my own dancers, music and venue?', 'Yes. Avatars and animation clips load from CLUB_ASSET_ORIGIN, so any host with the same paths works, and the venue, props and audio are generated by scripts in the repository. See the customization tutorial.'],
	['Is it open source?', 'Yes, Apache-2.0. The whole stack is in the repository: the three.js client, the Node server with its own x402 verifier and settler, the MCP server, Docker and Postgres setup, and the docs.'],
];

function landing(docs) {
	const root = '';
	const tipCurl = `curl -i "https://your-club.example/api/x402/dance-tip?dancer=1&dance=rumba"

HTTP/1.1 402 Payment Required
PAYMENT-REQUIRED: eyJ4NDAyVmVyc2lvbiI6Miwi...

{ "x402Version": 2, "accepts": [{ "scheme": "exact",
  "network": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
  "amount": "1000", "asset": "EPjFWdd5...USDC", "payTo": "<club wallet>" }] }`;
	const mcpJson = `{
  "mcpServers": {
    "x402-strip-club": {
      "command": "npx",
      "args": ["-y", "-p", "x402-strip-club", "x402-strip-club-mcp"],
      "env": { "X402_STRIP_CLUB_URL": "https://your-club.example" }
    }
  }
}`;
	const claudeCode = 'claude mcp add --transport http x402-strip-club https://your-club.example/mcp';
	const agentScript = 'node examples/tip-agent.mjs --url https://your-club.example \\\n  --keypair ./agent.json --dancer 1 --dance rumba';
	const clone = 'git clone https://github.com/nirholas/x402-strip-club\ncd x402-strip-club\nnpm install\nnpm run build\nnpm start            # http://localhost:8787, demo mode';
	const docker = 'docker build -t x402-strip-club .\ndocker run -p 8787:8787 x402-strip-club';
	const real = 'CLUB_PAYMENTS=x402 SOLANA_NETWORK=devnet \\\nCLUB_PAY_TO=<your wallet> npm start';

	const ld = [
		{
			'@context': 'https://schema.org',
			'@type': 'SoftwareApplication',
			name: NAME,
			alternateName: 'x402-strip-club',
			description: DESCRIPTION,
			url: `${SITE_URL}/`,
			image: `${SITE_URL}/og.png`,
			applicationCategory: 'GameApplication',
			applicationSubCategory: 'Browser 3D game, x402 micropayments demo',
			operatingSystem: 'Web browser (WebGL 2), Node.js server',
			softwareVersion: PKG.version,
			license: 'https://www.apache.org/licenses/LICENSE-2.0',
			codeRepository: REPO,
			sameAs: [REPO],
			author: { '@type': 'Person', name: 'nirholas', url: 'https://github.com/nirholas' },
			offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
			keywords: 'x402, HTTP 402, micropayments, Solana, USDC, AI agents, MCP, three.js, WebGL, nightclub game, self-hosted',
		},
		{
			'@context': 'https://schema.org',
			'@type': 'WebSite',
			name: NAME,
			url: `${SITE_URL}/`,
			description: DESCRIPTION,
		},
		{
			'@context': 'https://schema.org',
			'@type': 'FAQPage',
			mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
		},
	];

	const steps = [
		['Ask', 'The tipper requests a dance.', 'GET /api/x402/dance-tip?dancer=1&dance=rumba'],
		['Price', 'The club answers 402 Payment Required with the exact price in USDC.', '402 · PAYMENT-REQUIRED: {amount: "1000"}'],
		['Pay', 'The wallet or agent signs one USDC TransferChecked and retries the same request.', 'PAYMENT-SIGNATURE: base64(payload)'],
		['Dance', 'The club verifies the transaction, settles it on Solana and the dancer performs for the whole room.', '200 · ticket + PAYMENT-RESPONSE'],
	];

	const guides = docs.filter((d) => !d.rel.startsWith('tutorials/') && d.rel !== 'README.md');
	const tutorials = docs.filter((d) => d.rel.startsWith('tutorials/') && d.rel !== 'tutorials/README.md');

	return `${head({
		title: `${NAME}: tip a 3D dancer $0.001 over x402 on Solana`,
		description: DESCRIPTION,
		canonical: `${SITE_URL}/`,
		root,
		extra: ld.map(jsonLd).join('\n') + '\n',
	})}
<body class="home">
${topbar(root, 'home')}
<main id="main">
	<section class="hero">
		<div class="wrap hero-grid">
			<div class="hero-copy">
				<p class="kicker">HTTP 402 · Payment Required</p>
				<h1 class="neon"><span class="pink">x402</span> <span class="cyan">Strip Club</span></h1>
				<p class="tagline">${esc(TAGLINE)}</p>
				<p class="lede">A self-hostable 3D nightclub in your browser. Dancers perform a routine only when someone tips <strong>$0.001 in USDC</strong> over the <a href="https://x402.org" rel="noopener">x402</a> payment protocol on Solana. People tip with a wallet. AI agents tip by paying the HTTP 402 themselves.</p>
				<div class="cta">
					<a class="btn btn-primary" href="demo/">Enter the demo club</a>
					<a class="btn" href="${LIVE_CLUB}" rel="noopener">Live club (real USDC)</a>
					<a class="btn" href="${REPO}" rel="noopener">Star on GitHub</a>
					<a class="btn btn-ghost" href="docs/getting-started.html">Get started</a>
				</div>
				<ul class="chips" aria-label="Built with">
					<li>x402 v2</li><li>Solana USDC</li><li>MCP server</li><li>three.js</li><li>Apache-2.0</li>
				</ul>
				<p class="note">The demo runs entirely in your browser: tips are simulated, no wallet needed. The <a href="${LIVE_CLUB}" rel="noopener">live club on three.ws</a> takes real USDC on Solana.</p>
			</div>
			<div class="hero-art">${STAGE_SVG}<span class="price-tag">tip <b>$0.001</b></span></div>
		</div>
	</section>

	<section class="section" aria-labelledby="what">
		<div class="wrap">
			<h2 id="what">What it is</h2>
			<div class="cards">
				<article class="card">
					<h3>A real 3D club</h3>
					<p>Built with three.js. Walk in from the alley, get past the bouncer, pick one of three dancers (Nyx, Ari, Sable) and a routine: hip hop, rumba, capoeira, pole spins and full combos. A live feed and leaderboard show every tip in the room.</p>
				</article>
				<article class="card">
					<h3>Real micropayments</h3>
					<p>Every tip is an x402 v2 <code>exact</code> payment in USDC on Solana. Your server checks the transaction offline, simulates, sends and confirms it. No facilitator, no middleman, no account.</p>
				</article>
				<article class="card">
					<h3>Made for AI agents</h3>
					<p>Agents find the club through <code>/.well-known/x402</code>, <code>/openapi.json</code>, <code>/llms.txt</code> and an A2A agent card, and use it through a built-in MCP server with a hard spending cap.</p>
				</article>
				<article class="card">
					<h3>Yours to run</h3>
					<p>One Node process with no framework. Memory or Postgres storage, Docker image, reverse-proxy configs, Prometheus metrics, and a static demo build for any host.</p>
				</article>
			</div>
		</div>
	</section>

	<section class="section alt" aria-labelledby="how">
		<div class="wrap">
			<h2 id="how">How a tip works</h2>
			<p class="section-lede">Plain HTTP. The price is in the response, the proof of payment is in the next request.</p>
			<ol class="flow">
				${steps.map(([t, d, c], i) => `<li><span class="step-n" aria-hidden="true">${i + 1}</span><h3>${t}</h3><p>${d}</p><code>${esc(c)}</code></li>`).join('\n\t\t\t\t')}
			</ol>
			<p><a href="docs/payments-x402.html">Read the full payment flow →</a></p>
		</div>
	</section>

	<section class="section" aria-labelledby="agents">
		<div class="wrap">
			<h2 id="agents">For AI agents</h2>
			<p class="section-lede">Any HTTP client that can sign a Solana transaction can tip. Ask for a dance and read the price:</p>
			${codeBlock(tipCurl, 'http')}
			<div class="two">
				<div>
					<h3>MCP server</h3>
					<p>Read the room, quote prices and tip from Claude, ChatGPT, Cursor, VS Code, Windsurf, Gemini CLI or any MCP client. Local (stdio):</p>
					${codeBlock(mcpJson, 'json')}
					<p>Every club server also speaks MCP over Streamable HTTP at <code>/mcp</code>:</p>
					${codeBlock(claudeCode, 'sh')}
					<p class="muted">A local MCP server pays only with a keypair you configure and never more than <code>X402_STRIP_CLUB_MAX_USDC</code> (default 0.01). A remote <code>/mcp</code> never holds a key: it returns the payment requirements instead.</p>
				</div>
				<div>
					<h3>Plain script</h3>
					<p>The example agent pays from a keypair file with no help from the club's checkout routes, so it works against any Solana <code>exact</code> x402 server.</p>
					${codeBlock(agentScript, 'sh')}
					<h3>Discovery</h3>
					<ul class="plain">
						<li><code>/.well-known/x402</code> paid resources and their accepts</li>
						<li><code>/openapi.json</code> OpenAPI 3.1 with x402 payment info</li>
						<li><code>/llms.txt</code> and <code>/llms-full.txt</code></li>
						<li><code>/.well-known/mcp.json</code> MCP server card</li>
						<li><code>/.well-known/agent-card.json</code> A2A agent card</li>
					</ul>
					<p><a href="docs/${docs.some((d) => d.rel === 'mcp.md') ? 'mcp.html' : 'tutorials/03-tip-from-an-ai-agent.html'}">Set up your agent →</a></p>
				</div>
			</div>
		</div>
	</section>

	<section class="section alt" aria-labelledby="self-host">
		<div class="wrap">
			<h2 id="self-host">Run your own club</h2>
			<div class="three">
				<div><h3>From source</h3>${codeBlock(clone, 'sh')}</div>
				<div><h3>Docker</h3>${codeBlock(docker, 'sh')}<p class="muted">Add Postgres with <code>docker compose up</code>.</p></div>
				<div><h3>Real tips</h3>${codeBlock(real, 'sh')}<p class="muted">Try devnet first, then mainnet USDC.</p></div>
			</div>
			<div class="table"><table>
				<thead><tr><th>Mode</th><th>Payments</th><th>Needs</th><th>Use it for</th></tr></thead>
				<tbody>
					<tr><td>Static demo</td><td>Simulated in the browser</td><td>Any static host</td><td>Sharing, GitHub Pages</td></tr>
					<tr><td>Server, <code>CLUB_PAYMENTS=demo</code></td><td>Free, simulated</td><td>Node</td><td>Development, events without money</td></tr>
					<tr><td>Server, <code>CLUB_PAYMENTS=x402</code></td><td>Real USDC, devnet or mainnet</td><td>Node, a Solana wallet, an RPC</td><td>Production</td></tr>
				</tbody>
			</table></div>
		</div>
	</section>

	<section class="section" aria-labelledby="docs">
		<div class="wrap">
			<h2 id="docs">Documentation</h2>
			<div class="two">
				<div><h3>Guides</h3><ul class="plain links">${guides.map((d) => `<li><a href="${d.pagePath}">${esc(d.title)}</a><span>${esc(d.description)}</span></li>`).join('')}</ul></div>
				<div><h3>Tutorials</h3><ul class="plain links">${tutorials.map((d) => `<li><a href="${d.pagePath}">${esc(d.title)}</a><span>${esc(d.description)}</span></li>`).join('')}</ul></div>
			</div>
		</div>
	</section>

	<section class="section alt" aria-labelledby="faq">
		<div class="wrap narrow">
			<h2 id="faq">FAQ</h2>
			${FAQ.map(([q, a]) => `<details class="faq"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('\n\t\t\t')}
		</div>
	</section>

	<section class="section" aria-labelledby="content">
		<div class="wrap narrow">
			<h2 id="content">Content note</h2>
			<p>x402 Strip Club is a stylised pole-dance and nightclub game. The dancers are fully clothed 3D avatars performing dance routines. There is no nudity and no sexual content. The name is a nod to the setting; the point of the project is HTTP-native micropayments for people and AI agents.</p>
		</div>
	</section>
</main>
${footer(root)}
</body>
</html>
`;
}

// ─── Doc pages ──────────────────────────────────────────────────────────────

function sidebar(page, docs) {
	const section = (label, items) => `<p class="side-h">${label}</p><ul>${items.map((d) => `<li><a href="${relUrl(page.pagePath, d.pagePath)}"${d === page ? ' aria-current="page"' : ''}>${esc(d.rel.endsWith('README.md') ? (d.rel.startsWith('tutorials/') ? 'All tutorials' : 'Overview') : d.title)}</a></li>`).join('')}</ul>`;
	const guides = docs.filter((d) => !d.rel.startsWith('tutorials/'));
	const tutorials = docs.filter((d) => d.rel.startsWith('tutorials/'));
	return `<details class="side" open><summary>Documentation</summary><nav aria-label="Documentation">${section('Guides', guides)}${section('Tutorials', tutorials)}</nav></details>`;
}

function docPage(page, docs, idx) {
	const root = '../'.repeat(page.pagePath.split('/').length - 1);
	const canonical = `${SITE_URL}/${page.pagePath.replace(/index\.html$/, '')}`;
	const crumbs = [{ name: NAME, url: `${SITE_URL}/`, href: root || './' }, { name: 'Docs', url: `${SITE_URL}/docs/`, href: relUrl(page.pagePath, 'docs/index.html') }];
	if (page.rel.startsWith('tutorials/')) crumbs.push({ name: 'Tutorials', url: `${SITE_URL}/docs/tutorials/`, href: relUrl(page.pagePath, 'docs/tutorials/index.html') });
	if (!page.rel.endsWith('README.md')) crumbs.push({ name: page.title, url: canonical, href: null });
	const ld = [
		{
			'@context': 'https://schema.org',
			'@type': 'TechArticle',
			headline: page.title,
			description: page.description,
			url: canonical,
			image: `${SITE_URL}/og.png`,
			inLanguage: 'en',
			isPartOf: { '@type': 'WebSite', name: NAME, url: `${SITE_URL}/` },
			author: { '@type': 'Person', name: 'nirholas', url: 'https://github.com/nirholas' },
			publisher: { '@type': 'Organization', name: NAME, url: `${SITE_URL}/` },
			license: 'https://www.apache.org/licenses/LICENSE-2.0',
			about: ['x402', 'Solana', 'USDC micropayments', 'three.js'],
		},
		{
			'@context': 'https://schema.org',
			'@type': 'BreadcrumbList',
			itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.url })),
		},
	];
	const prev = docs[idx - 1];
	const next = docs[idx + 1];
	const toc = page.toc.filter((t) => t.depth === 2);
	return `${head({
		title: page.rel === 'README.md' ? `Documentation · ${NAME}` : `${page.title} · ${NAME} docs`,
		description: page.description,
		canonical,
		root,
		type: 'article',
		extra: ld.map(jsonLd).join('\n') + '\n',
	})}
<body class="doc">
${topbar(root, page.rel.startsWith('tutorials/') ? 'tutorials' : 'docs')}
<div class="wrap doc-grid">
	<aside>${sidebar(page, docs)}</aside>
	<main id="main">
		<nav class="crumbs" aria-label="Breadcrumb"><ol>${crumbs.map((c) => `<li>${c.href ? `<a href="${c.href}">${esc(c.name)}</a>` : `<span aria-current="page">${esc(c.name)}</span>`}</li>`).join('')}</ol></nav>
		<article class="prose">
${page.html}
		</article>
		${toc.length > 2 ? `<details class="toc"><summary>On this page</summary><ul>${toc.map((t) => `<li><a href="#${t.id}">${esc(t.text)}</a></li>`).join('')}</ul></details>` : ''}
		<nav class="pager" aria-label="Pages">
			${prev ? `<a class="prev" href="${relUrl(page.pagePath, prev.pagePath)}"><span>Previous</span>${esc(prev.title)}</a>` : '<span></span>'}
			${next ? `<a class="next" href="${relUrl(page.pagePath, next.pagePath)}"><span>Next</span>${esc(next.title)}</a>` : '<span></span>'}
		</nav>
		<p class="edit"><a href="${REPO}/edit/main/${page.repoPath}" rel="noopener">Edit this page on GitHub</a> · <a href="${REPO}/blob/main/${page.repoPath}" rel="noopener">View Markdown</a></p>
	</main>
</div>
${footer(root)}
</body>
</html>
`;
}

function notFound() {
	return `${head({ title: `Page not found · ${NAME}`, description: DESCRIPTION, canonical: `${SITE_URL}/404.html`, root: `${SITE_URL}/` }).replace('index, follow', 'noindex')}
<body>
${topbar(`${SITE_URL}/`, '')}
<main id="main" class="wrap narrow lost">
	<p class="kicker">HTTP 404</p>
	<h1 class="neon"><span class="pink">Wrong</span> <span class="cyan">door</span></h1>
	<p>This page is not on the list. Try the <a href="${SITE_URL}/">front entrance</a>, the <a href="${SITE_URL}/docs/">docs</a> or the <a href="${SITE_URL}/demo/">demo club</a>.</p>
</main>
${footer(`${SITE_URL}/`)}
</body>
</html>
`;
}

// ─── CSS ────────────────────────────────────────────────────────────────────

const CSS = `:root{--bg:#0b0410;--bg2:#120719;--panel:#1a0b24;--line:#3a1f4d;--text:#f2e8f7;--muted:#bba8c9;--pink:#ff3dc9;--pink2:#ff8fe6;--cyan:#36e6ff;--violet:#b47bff;
--font:system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace}
*{box-sizing:border-box}
html{scroll-behavior:smooth;-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.65 var(--font)}
a{color:var(--cyan);text-underline-offset:.18em}
a:hover{color:#9ff5ff}
:focus-visible{outline:3px solid var(--cyan);outline-offset:3px;border-radius:4px}
code{font-family:var(--mono);font-size:.9em;background:#231030;border:1px solid var(--line);border-radius:5px;padding:.08em .35em;color:#ffd6f4;overflow-wrap:anywhere}
img{max-width:100%;height:auto}
.skip{position:absolute;left:-999px;top:8px;background:var(--cyan);color:#000;padding:8px 12px;border-radius:6px;z-index:10}
.skip:focus{left:8px}
.wrap{max-width:1160px;margin:0 auto;padding:0 20px}
.narrow{max-width:820px}
.muted{color:var(--muted)}
.topbar{position:sticky;top:0;z-index:5;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:10px 20px;background:rgba(11,4,16,.88);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
.brand{display:flex;align-items:center;gap:10px;color:var(--text);text-decoration:none;font-weight:800;letter-spacing:.01em}
.brand-mark{font:800 12px/1 var(--mono);color:#0b0410;background:var(--pink);padding:5px 6px;border-radius:6px;box-shadow:0 0 14px rgba(255,61,201,.6)}
.topbar nav{display:flex;gap:4px;flex-wrap:wrap}
.topbar nav a{color:var(--text);text-decoration:none;padding:6px 10px;border-radius:8px;font-weight:600;font-size:.95rem}
.topbar nav a:hover,.topbar nav a[aria-current]{background:#24102f;color:var(--pink2)}
.hero{background:radial-gradient(ellipse 55% 75% at 75% 30%,#3a0a4d 0%,#160622 55%,var(--bg) 100%);border-bottom:1px solid var(--line);overflow:hidden}
.hero-grid{display:grid;grid-template-columns:1.35fr 1fr;gap:24px;align-items:center;padding-top:56px;padding-bottom:48px}
.kicker{font:700 .8rem/1 var(--font);letter-spacing:.3em;text-transform:uppercase;color:var(--cyan);text-shadow:0 0 12px rgba(54,230,255,.7);margin:0 0 14px}
.neon{font-size:clamp(2.6rem,7vw,5.2rem);line-height:.98;font-weight:900;letter-spacing:-.02em;margin:0}
.neon span{display:inline-block}
.pink{color:#ffe9fb;text-shadow:0 0 6px var(--pink),0 0 22px var(--pink),0 0 48px rgba(255,61,201,.6)}
.cyan{color:#e9fdff;text-shadow:0 0 6px var(--cyan),0 0 22px var(--cyan),0 0 48px rgba(54,230,255,.55)}
.tagline{font-size:clamp(1.15rem,2.4vw,1.45rem);font-weight:650;color:#ffd6f4;margin:18px 0 8px}
.lede{font-size:1.08rem;color:#e6d6ef;max-width:42em}
.cta{display:flex;flex-wrap:wrap;gap:12px;margin:24px 0 18px}
.btn{display:inline-block;padding:12px 20px;border-radius:12px;border:2px solid var(--cyan);color:var(--text);text-decoration:none;font-weight:700;box-shadow:0 0 14px rgba(54,230,255,.25)}
.btn:hover{background:rgba(54,230,255,.1);color:#fff}
.btn-primary{background:var(--pink);border-color:var(--pink);color:#14020f;box-shadow:0 0 24px rgba(255,61,201,.55)}
.btn-primary:hover{background:var(--pink2);color:#14020f}
.btn-ghost{border-color:var(--line);box-shadow:none}
.chips{display:flex;flex-wrap:wrap;gap:8px;list-style:none;padding:0;margin:0}
.chips li{font-size:.82rem;font-weight:700;padding:4px 12px;border-radius:999px;border:1.5px solid var(--violet);color:#eadcff;background:rgba(180,123,255,.08)}
.chips li:nth-child(3n+1){border-color:var(--pink);color:#ffd6f4;background:rgba(255,61,201,.08)}
.chips li:nth-child(3n+2){border-color:var(--cyan);color:#d8fbff;background:rgba(54,230,255,.08)}
.note{color:var(--muted);font-size:.92rem;margin-top:14px}
.hero-art{position:relative;max-width:380px;justify-self:center;width:100%}
.stage-art{width:100%;height:auto;display:block}
.beam{transform-origin:200px 10px;animation:sway 6s ease-in-out infinite alternate}
.beam-l{animation-duration:7.5s}.beam-r{animation-duration:5.2s;animation-direction:alternate-reverse}
@keyframes sway{from{transform:rotate(-3deg)}to{transform:rotate(3deg)}}
.price-tag{position:absolute;right:4%;top:6%;font-weight:800;color:#0b0410;background:var(--cyan);padding:5px 10px;border-radius:8px;box-shadow:0 0 22px rgba(54,230,255,.75);transform:rotate(4deg)}
.price-tag b{font-family:var(--mono)}
.section{padding:64px 0}
.section.alt{background:var(--bg2);border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.section h2{font-size:clamp(1.6rem,3.5vw,2.2rem);margin:0 0 12px;letter-spacing:-.01em}
.section h2::after{content:'';display:block;width:64px;height:3px;margin-top:10px;background:linear-gradient(90deg,var(--pink),var(--cyan));border-radius:3px;box-shadow:0 0 12px rgba(255,61,201,.6)}
.section-lede{color:var(--muted);margin-top:0}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin-top:24px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:20px}
.card h3{margin:0 0 8px;color:var(--pink2)}
.card p{margin:0;color:#e3d3ec;font-size:.96rem}
.flow{list-style:none;padding:0;display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin:28px 0 18px;counter-reset:s}
.flow li{position:relative;background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:20px 18px}
.flow li:not(:last-child)::after{content:'→';position:absolute;right:-15px;top:22px;color:var(--pink);font-weight:900;text-shadow:0 0 10px var(--pink)}
.flow h3{margin:8px 0 6px}
.flow p{margin:0 0 12px;color:#e3d3ec;font-size:.95rem}
.flow code{display:block;font-size:.78rem}
.step-n{display:inline-grid;place-items:center;width:32px;height:32px;border-radius:50%;background:var(--pink);color:#14020f;font-weight:900;box-shadow:0 0 16px rgba(255,61,201,.6)}
.two>*,.three>*,.cards>*,.flow>*,.hero-grid>*,.doc-grid>*{min-width:0}
.section .narrow{max-width:1160px}
.section .narrow>*{max-width:820px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:28px;margin-top:20px}
.three{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;margin:20px 0}
.two h3,.three h3{margin:18px 0 8px}
.plain{list-style:none;padding:0;margin:0}
.plain li{margin:6px 0}
.links li{display:flex;flex-direction:column;padding:10px 0;border-bottom:1px solid var(--line)}
.links a{font-weight:700}
.links span{color:var(--muted);font-size:.9rem}
.code{position:relative;margin:14px 0;max-width:100%}
.code pre{padding-right:64px}
.code pre,pre{margin:0;background:#0f0616;border:1px solid var(--line);border-radius:12px;padding:16px 18px;overflow:auto;font:13.5px/1.55 var(--mono);color:#efe3f7;tab-size:2}
pre code{background:none;border:0;padding:0;color:inherit;font-size:inherit}
.copy{position:absolute;top:8px;right:8px;font:600 .75rem var(--font);color:var(--text);background:#2a1338;border:1px solid var(--line);border-radius:7px;padding:4px 9px;cursor:pointer}
.copy:hover{border-color:var(--cyan)}
.table{overflow-x:auto;margin:16px 0}
table{border-collapse:collapse;width:100%;font-size:.95rem}
th,td{border:1px solid var(--line);padding:8px 12px;text-align:left;vertical-align:top}
th{background:#1d0c28;color:var(--pink2)}
.faq{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:0 18px;margin:10px 0}
.faq summary{cursor:pointer;font-weight:700;padding:14px 0;list-style-position:outside}
.faq p{margin:0 0 16px;color:#e3d3ec}
.footer{border-top:1px solid var(--line);padding:40px 0;background:#08030c;color:var(--muted);font-size:.93rem}
.footer-grid{display:grid;grid-template-columns:2fr 1fr;gap:24px}
.footer nav{display:flex;gap:40px}
.footer ul{list-style:none;padding:0;margin:0}
.footer li{margin:6px 0}
.footer-brand{font-weight:800;color:var(--text);font-size:1.1rem}
.doc-grid{display:grid;grid-template-columns:250px minmax(0,1fr);gap:40px;padding-top:28px;padding-bottom:56px}
.side{position:sticky;top:72px;max-height:calc(100vh - 90px);overflow:auto}
.side summary{display:none}
.side-h{font-size:.75rem;letter-spacing:.18em;text-transform:uppercase;color:var(--cyan);margin:18px 0 6px;font-weight:700}
.side ul{list-style:none;padding:0;margin:0}
.side a{display:block;padding:5px 10px;border-radius:8px;color:var(--text);text-decoration:none;font-size:.94rem;border-left:2px solid transparent}
.side a:hover{background:#1d0c28}
.side a[aria-current]{background:#24102f;color:var(--pink2);border-left-color:var(--pink)}
.crumbs ol{list-style:none;display:flex;flex-wrap:wrap;gap:6px;padding:0;margin:0 0 8px;font-size:.88rem;color:var(--muted)}
.crumbs li:not(:last-child)::after{content:'/';margin-left:6px;color:var(--line)}
.prose{max-width:780px}
.prose h1{font-size:clamp(2rem,4vw,2.6rem);line-height:1.15;margin:.2em 0 .5em;color:#ffe9fb;text-shadow:0 0 18px rgba(255,61,201,.45)}
.prose h2{margin-top:2em;padding-top:.4em;border-top:1px solid var(--line);color:var(--pink2)}
.prose h3{margin-top:1.6em;color:#d8fbff}
.prose h2,.prose h3,.prose h4{position:relative;scroll-margin-top:80px}
.anchor{position:absolute;left:-1.1em;opacity:0;text-decoration:none;color:var(--muted)}
.prose :is(h2,h3,h4):hover .anchor,.anchor:focus{opacity:1}
.prose li{margin:4px 0}
.prose blockquote{margin:16px 0;padding:8px 16px;border-left:3px solid var(--pink);background:#160a1f;border-radius:0 10px 10px 0}
.diagram{margin:16px 0}
.diagram figcaption{color:var(--muted);font-size:.85rem;margin-top:6px}
.toc{margin:28px 0;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:10px 16px}
.toc summary{cursor:pointer;font-weight:700}
.pager{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:40px}
.pager a{display:flex;flex-direction:column;padding:14px 16px;border:1px solid var(--line);border-radius:12px;text-decoration:none;font-weight:700;color:var(--text)}
.pager a:hover{border-color:var(--pink)}
.pager span{font-size:.78rem;color:var(--muted);font-weight:600;text-transform:uppercase;letter-spacing:.12em}
.pager .next{text-align:right}
.edit{margin-top:24px;font-size:.9rem;color:var(--muted)}
.lost{padding:80px 20px;text-align:center}
@media (max-width:960px){
	.hero-grid{grid-template-columns:1fr}
	.hero-art{max-width:260px;order:-1}
	.cards,.flow{grid-template-columns:1fr 1fr}
	.flow li::after{display:none}
	.two,.three,.footer-grid{grid-template-columns:1fr}
	.doc-grid{grid-template-columns:1fr;gap:12px}
	.side{position:static;max-height:none;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:6px 14px}
	.side summary{display:list-item;cursor:pointer;font-weight:700;padding:6px 0}
}
@media (max-width:560px){
	.cards,.flow{grid-template-columns:1fr}
	.topbar{flex-direction:column;align-items:flex-start;gap:6px}
	.footer nav{flex-direction:column;gap:12px}
}
@media (prefers-reduced-motion:reduce){*{animation:none!important;scroll-behavior:auto!important}}
`;

// ─── Discovery files ────────────────────────────────────────────────────────

async function discoveryFiles(pages) {
	try {
		const mod = await import('../server/discovery.mjs');
		if (typeof mod.staticDiscoveryFiles === 'function') {
			return { files: await mod.staticDiscoveryFiles({ baseUrl: SITE_URL, pages }), source: 'server/discovery.mjs' };
		}
	} catch (err) {
		console.warn(`[site] server/discovery.mjs unavailable (${err.message}); writing fallback discovery files`);
	}
	const files = {
		'robots.txt': `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n# LLM guide: ${SITE_URL}/llms.txt\n`,
		'sitemap.xml': `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map((u) => `\t<url><loc>${esc(u)}</loc></url>`).join('\n')}\n</urlset>\n`,
	};
	for (const name of ['llms.txt', 'llms-full.txt']) {
		const p = join(ROOT, name);
		if (existsSync(p)) files[name] = readFileSync(p, 'utf8');
	}
	return { files, source: 'fallback' };
}

// ─── Build ──────────────────────────────────────────────────────────────────

async function main() {
	const t0 = Date.now();
	mkdirSync(OUT, { recursive: true });
	for (const name of readdirSync(OUT)) rmSync(join(OUT, name), { recursive: true, force: true });

	const rels = listDocs();
	const docSet = new Set(rels);
	const docs = rels.map((rel) => renderDoc(rel, readFileSync(join(DOCS, rel), 'utf8'), docSet));

	write('assets/site.css', CSS);
	write('assets/site.js', SITE_JS);
	write('_headers', await headersFile());
	write('index.html', landing(docs));
	docs.forEach((page, i) => write(page.pagePath, docPage(page, docs, i)));
	for (const asset of new Set(docs.flatMap((d) => [...d.assets]))) {
		mkdirSync(dirname(join(OUT, asset)), { recursive: true });
		copyFileSync(join(ROOT, asset), join(OUT, asset));
	}
	write('404.html', notFound());
	write('.nojekyll', '');
	const og = join(ROOT, 'docs/media/og.png');
	if (existsSync(og)) copyFileSync(og, join(OUT, 'og.png'));
	else console.warn('[site] docs/media/og.png missing; run `node scripts/render-media.mjs`');
	if (existsSync(join(ROOT, 'public/favicon.svg'))) copyFileSync(join(ROOT, 'public/favicon.svg'), join(OUT, 'favicon.svg'));

	const demo = join(ROOT, 'dist-static');
	if (existsSync(join(demo, 'index.html'))) {
		cpSync(demo, join(OUT, 'demo'), { recursive: true });
	} else {
		console.warn('[site] dist-static/ not built; writing a placeholder _site/demo/ (run `npm run build:static` first)');
		write('demo/index.html', `${head({ title: `Demo · ${NAME}`, description: DESCRIPTION, canonical: `${SITE_URL}/demo/`, root: '../' })}
<body>${topbar('../', 'demo')}<main id="main" class="wrap narrow lost"><p class="kicker">Demo</p><h1 class="neon"><span class="pink">Doors</span> <span class="cyan">opening soon</span></h1>
<p>The static demo was not part of this build. Run it yourself in a minute: <a href="${REPO}">${REPO}</a></p></main>${footer('../')}</body></html>
`);
	}

	const pages = [`${SITE_URL}/`, `${SITE_URL}/demo/`, ...docs.map((d) => `${SITE_URL}/${d.pagePath.replace(/index\.html$/, '')}`)];
	const { files, source } = await discoveryFiles(pages);
	for (const [rel, content] of Object.entries(files)) {
		if (content == null) continue;
		write(rel, typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n');
	}

	const count = (dir) => readdirSync(dir).reduce((n, name) => {
		const p = join(dir, name);
		return n + (statSync(p).isDirectory() ? count(p) : 1);
	}, 0);
	console.log(`[site] ${docs.length} docs pages, discovery from ${source} (${Object.keys(files).length} files), ${count(OUT)} files in ${relative(ROOT, OUT) || OUT}/ in ${Date.now() - t0} ms`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
