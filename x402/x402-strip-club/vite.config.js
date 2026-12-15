// Vite config for the club client.
//
//   npm run dev            client with hot reload; the Node API (server/app.mjs)
//                          is mounted in-process for /api, /.well-known,
//                          /openapi.json, /llms.txt, /mcp and /metrics, in demo
//                          mode unless CLUB_PAYMENTS says otherwise
//   npm run build          dist/         served by `npm start` (server/index.mjs)
//   npm run build:static   dist-static/  CLUB_STATIC=1: the API runs in the page
//                          (src/static-api/), deployable to any static host
//
// `base: './'` makes every built URL relative, so both builds work at the root
// of a host and under a sub-path (GitHub Pages serves the demo from
// /x402-strip-club/demo/). Paths the scene code builds at runtime go through
// src/config.js for the same reason.
//
// CLUB_PUBLIC_URL (absolute URL of the page, trailing slash) makes the
// canonical link and the Open Graph / Twitter image URLs absolute. The static
// build defaults to the GitHub Pages demo.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defineConfig } from 'vite';

const ROOT = dirname(fileURLToPath(import.meta.url));
const STATIC = process.env.CLUB_STATIC === '1';
const PKG = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
const REPO_URL = 'https://github.com/nirholas/x402-strip-club';
const PAGES_DEMO_URL = 'https://nirholas.github.io/x402-strip-club/demo/';
const SERVER_APP = resolve(ROOT, 'server/app.mjs');

/** Routes the Node app answers in dev. Everything else is Vite's. */
export const DEV_API_ROUTE = /^\/(?:api\/|\.well-known\/|openapi\.json$|llms(?:-full)?\.txt$|robots\.txt$|sitemap\.xml$|agent\.json$|mcp(?:\/|$)|metrics$)/;

function siteUrl() {
	const raw = (process.env.CLUB_PUBLIC_URL || '').trim() || (STATIC ? PAGES_DEMO_URL : '');
	if (!raw) return '';
	try {
		const u = new URL(raw);
		if (!u.pathname.endsWith('/')) u.pathname += '/';
		return u.href;
	} catch {
		throw new Error(`CLUB_PUBLIC_URL must be an absolute URL, got "${raw}"`);
	}
}

const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** The share/SEO block of index.html: canonical, Open Graph, Twitter, JSON-LD. */
export function seoBlock({ url, isStatic, version }) {
	const title = 'x402 Strip Club: tip a 3D dancer in USDC over x402';
	const description = 'A browser 3D nightclub. Pick a dancer and a routine, tip $0.001 in USDC over x402 on Solana, and she takes the pole. Open source, self-hostable, with a free demo mode.';
	const image = (url || './') + 'og.png';
	const imageAlt = 'Three dancers at neon-lit poles on the x402 Strip Club stage';
	const ld = {
		'@context': 'https://schema.org',
		'@graph': [
			{
				'@type': ['VideoGame', 'WebApplication'],
				'@id': (url || '') + '#app',
				name: 'x402 Strip Club',
				description,
				...(url ? { url } : {}),
				image: url ? image : undefined,
				applicationCategory: 'GameApplication',
				applicationSubCategory: 'Browser 3D game',
				genre: ['Music', 'Simulation'],
				gamePlatform: 'Web browser',
				operatingSystem: 'Any (modern browser; WebGL for 3D)',
				browserRequirements: 'Requires JavaScript. WebGL 2 for the 3D club; a 2D club runs without it.',
				softwareVersion: version,
				isAccessibleForFree: true,
				inLanguage: 'en',
				offers: [
					{ '@type': 'Offer', name: 'Dance tip', price: '0.001', priceCurrency: 'USDC', description: 'One routine by the dancer you tip, paid with x402 on Solana' },
					{ '@type': 'Offer', name: 'Cover charge', price: '0.01', priceCurrency: 'USDC', description: 'Entry for the night' },
				],
				author: { '@type': 'Person', name: 'nirholas', url: 'https://github.com/nirholas' },
				sameAs: [REPO_URL],
			},
			{
				'@type': 'SoftwareSourceCode',
				name: 'x402-strip-club',
				codeRepository: REPO_URL,
				license: 'https://www.apache.org/licenses/LICENSE-2.0',
				programmingLanguage: 'JavaScript',
				runtimePlatform: 'Node.js, web browser',
				author: { '@type': 'Person', name: 'nirholas', url: 'https://github.com/nirholas' },
				...(url ? { targetProduct: { '@id': url + '#app' } } : {}),
			},
		],
	};
	const tags = [
		url ? `<link rel="canonical" href="${escAttr(url)}" />` : '',
		'<meta property="og:type" content="website" />',
		'<meta property="og:site_name" content="x402 Strip Club" />',
		`<meta property="og:title" content="${escAttr(title)}" />`,
		`<meta property="og:description" content="${escAttr(description)}" />`,
		url ? `<meta property="og:url" content="${escAttr(url)}" />` : '',
		`<meta property="og:image" content="${escAttr(image)}" />`,
		'<meta property="og:image:type" content="image/png" />',
		'<meta property="og:image:width" content="1200" />',
		'<meta property="og:image:height" content="630" />',
		`<meta property="og:image:alt" content="${escAttr(imageAlt)}" />`,
		'<meta property="og:locale" content="en_US" />',
		'<meta name="twitter:card" content="summary_large_image" />',
		`<meta name="twitter:title" content="${escAttr(title)}" />`,
		`<meta name="twitter:description" content="${escAttr(description)}" />`,
		`<meta name="twitter:image" content="${escAttr(image)}" />`,
		`<meta name="twitter:image:alt" content="${escAttr(imageAlt)}" />`,
		isStatic ? '<meta name="x402-strip-club:mode" content="static-demo" />' : '',
		`<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`,
	];
	return tags.filter(Boolean).join('\n\t\t');
}

/**
 * Discovery links for agents. Added after Vite's asset pass: Vite would
 * otherwise bundle a repo-root llms.txt as a hashed asset and freeze it.
 */
export function discoveryLinks({ isStatic }) {
	const links = ['<link rel="alternate" type="text/plain" href="llms.txt" title="LLM guide" />'];
	if (!isStatic) {
		links.push(
			'<link rel="help" type="application/json" href=".well-known/x402" title="x402 payment discovery" />',
			'<link rel="service-desc" type="application/json" href="openapi.json" title="OpenAPI" />',
		);
	}
	return links.join('\n\t\t');
}

/** Apply the build variant to index.html: SEO block and server/static-only parts. */
export function renderIndexHtml(html, { url, isStatic, version }) {
	const keep = isStatic ? 'static-only' : 'server-only';
	const drop = isStatic ? 'server-only' : 'static-only';
	return html
		.replace(new RegExp(`<!--${drop}-->[\\s\\S]*?<!--/${drop}-->`, 'g'), '')
		.replace(new RegExp(`<!--/?${keep}-->`, 'g'), '')
		.replace('<!--club:seo-->', seoBlock({ url, isStatic, version }))
		.replaceAll('__CLUB_URL__', url || 'https://your-club.example/');
}

function clubHtml() {
	return [
		{
			name: 'club-html',
			transformIndexHtml: {
				order: 'pre',
				handler: (html) => renderIndexHtml(html, { url: siteUrl(), isStatic: STATIC, version: PKG.version }),
			},
		},
		{
			name: 'club-html-discovery',
			transformIndexHtml: {
				order: 'post',
				handler: (html) => html.replace('<!--club:discovery-->', discoveryLinks({ isStatic: STATIC })),
			},
		},
	];
}

/**
 * Files the page links to that live outside public/: the share image the
 * docs build renders (docs/media/og.png) and, for the static demo, the LLM
 * guide (the server answers /llms.txt itself). Copied when they exist.
 */
function clubExtras() {
	const extras = [
		{ from: 'docs/media/og.png', to: 'og.png' },
		...(STATIC ? [{ from: 'llms.txt', to: 'llms.txt' }] : []),
	];
	return {
		name: 'club-extras',
		apply: 'build',
		generateBundle() {
			for (const { from, to } of extras) {
				const src = resolve(ROOT, from);
				if (!existsSync(src)) {
					this.warn(`${from} not found; ${to} is not part of this build`);
					continue;
				}
				this.emitFile({ type: 'asset', fileName: to, source: readFileSync(src) });
			}
		},
	};
}

/**
 * three.js's DRACOLoader and KTX2Loader carry default decoder URLs written as
 * `new URL('../libs/...', import.meta.url)`, so Vite emits every decoder
 * (both Draco variants plus Basis, ~1.9 MB) as hashed assets. The client never
 * fetches them: src/loaders/gltf.js always points the loaders at public/three/.
 * Blank the defaults so the build ships one copy, and warn if a three.js
 * upgrade changes the pattern and the copies come back.
 */
export const THREE_DECODER_URL = /new URL\(\s*(['"])\.\.\/libs\/(?:draco|basis)\/[^'"]+\1\s*,\s*import\.meta\.url\s*\)\.toString\(\)/g;
const THREE_DECODER_MODULE = /node_modules\/three\/examples\/jsm\/loaders\/(?:DRACOLoader|KTX2Loader)\.js$/;

export function threeDecoderDefaults() {
	return {
		name: 'club-three-decoder-defaults',
		apply: 'build',
		enforce: 'pre',
		transform(code, id) {
			if (!THREE_DECODER_MODULE.test(id.split('?')[0])) return null;
			const out = code.replace(THREE_DECODER_URL, "''");
			if (out === code) this.warn(`${id}: no default decoder URLs found; check the duplicate decoder assets in the build`);
			return { code: out, map: null };
		},
		generateBundle(_opts, bundle) {
			const dupes = Object.keys(bundle).filter((f) => /^assets\/(?:draco|basis)_/.test(f));
			if (dupes.length) this.warn(`three.js decoders bundled as assets (never fetched): ${dupes.join(', ')}`);
		},
	};
}

/** Mount the Node API in the dev server (lazily, so builds never need it). */
function clubDevApi() {
	return {
		name: 'club-dev-api',
		apply: 'serve',
		configureServer(server) {
			if (STATIC) {
				server.config.logger.info('  club: static demo mode, the API runs in the page (src/static-api/)');
				return;
			}
			if (!existsSync(SERVER_APP)) {
				server.config.logger.warn('  club: server/app.mjs not found; /api is not available in dev');
				return;
			}
			let appPromise = null;
			const load = async () => {
				const imp = (p) => import(pathToFileURL(resolve(ROOT, p)).href);
				const [{ loadConfig }, { createStore }, { createApp }, { createLogger }] = await Promise.all([
					imp('server/config.mjs'), imp('server/store/index.mjs'), imp('server/app.mjs'), imp('server/log.mjs'),
				]);
				const env = { ...process.env, CLUB_PAYMENTS: process.env.CLUB_PAYMENTS || 'demo' };
				const config = loadConfig(env);
				const logger = createLogger({ level: config.logLevel ?? 'info' });
				const store = await createStore(config, { logger });
				await store.init?.();
				const app = createApp({ config, store, logger, serveStatic: false });
				server.httpServer?.once('close', () => {
					Promise.resolve(app.close?.()).finally(() => store.close?.());
				});
				server.config.logger.info(`  club: API mounted from server/app.mjs (payments: ${config.payments}, store: ${store.kind})`);
				return app;
			};
			server.middlewares.use((req, res, next) => {
				const path = (req.url || '/').split('?')[0];
				if (!DEV_API_ROUTE.test(path)) return next();
				appPromise ??= load().catch((err) => {
					appPromise = null;
					throw err;
				});
				appPromise
					.then((app) => app.handle(req, res))
					.catch((err) => {
						server.config.logger.error(`club: dev API failed: ${err?.stack || err}`);
						if (res.headersSent) return res.end();
						res.statusCode = 503;
						res.setHeader('content-type', 'application/json');
						res.end(JSON.stringify({ ok: false, error: 'dev_api_unavailable', message: String(err?.message || err) }));
					});
			});
		},
	};
}

export default defineConfig({
	base: './',
	clearScreen: false,
	define: {
		__CLUB_STATIC__: JSON.stringify(STATIC),
		__CLUB_VERSION__: JSON.stringify(PKG.version),
	},
	plugins: [threeDecoderDefaults(), ...clubHtml(), clubExtras(), clubDevApi()],
	server: {
		port: Number(process.env.VITE_PORT) || 5173,
	},
	preview: {
		port: 4173,
	},
	build: {
		target: 'es2022',
		outDir: 'dist',
		emptyOutDir: true,
		sourcemap: false,
		// three.js plus postprocessing is one big, cacheable vendor chunk; the
		// scene modules load after the config and checkout are up.
		chunkSizeWarningLimit: 1200,
		rollupOptions: {
			output: {
				manualChunks(id) {
					if (id.includes('node_modules/three/')) return 'three';
					if (id.includes('node_modules/postprocessing/')) return 'three';
					if (id.includes('node_modules/@solana/')) return 'solana';
					return undefined;
				},
			},
		},
	},
	test: {
		include: ['tests/**/*.test.js'],
		exclude: ['node_modules/**', 'dist/**', 'dist-static/**', '_site/**'],
	},
});
