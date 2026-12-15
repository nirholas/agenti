// Content-Security-Policy for the HTML the server sends (the built club and
// the API landing page).
//
// What the client actually loads, and why each source is in the policy:
//   'self'                 the built club, /three/draco + /three/basis decoders,
//                          /api (fetch, EventSource), /club audio
//   CLUB_ASSET_ORIGIN      avatars, textures, audio and the meshopt decoder
//                          (src/config.js assetUrl), fetched and <script>-loaded
//   'wasm-unsafe-eval'     Draco and Basis decoders compile WebAssembly
//   blob: workers          three.js decoder workers are built from blobs
//   three CDNs             <model-viewer> for the agent picker, first that loads
//                          wins (src/shared/model-viewer-loader.js)
//   www.gstatic.com        model-viewer's default Draco decoder for compressed
//                          agent models (fetched, then run in a blob worker)
//   'unsafe-inline' styles the UI sets style attributes and model-viewer
//                          injects styles; scripts stay strict
//
// Browser wallets (Phantom, Solflare, Backpack) inject their provider from an
// extension content script, which a page policy does not govern.
//
// CLUB_CSP picks the mode:
//   report-only (default)  Content-Security-Policy-Report-Only; violations are
//                          POSTed to /api/csp-report and logged. frame-ancestors
//                          is still enforced (browsers ignore it in report-only),
//                          so the club cannot be framed by another site.
//   enforce                Content-Security-Policy, same reporting.
//   off                    no policy headers at all.
// CLUB_FRAME_ANCESTORS widens framing: `*`, or space-separated origins.

export const CSP_MODES = Object.freeze(['report-only', 'enforce', 'off']);
export const CSP_REPORT_PATH = '/api/csp-report';
export const MODEL_VIEWER_CDNS = Object.freeze(['https://cdn.jsdelivr.net', 'https://cdnjs.cloudflare.com', 'https://unpkg.com']);
const DRACO_CDN = 'https://www.gstatic.com';

/** Parse CLUB_FRAME_ANCESTORS into CSP source expressions; null when invalid. */
export function parseFrameAncestors(raw) {
	const v = String(raw ?? '').trim();
	if (!v) return ["'self'"];
	if (v === '*') return ['*'];
	if (v === "'none'" || v === 'none') return ["'none'"];
	const out = ["'self'"];
	for (const part of v.split(/[\s,]+/).filter(Boolean)) {
		if (part === "'self'" || part === 'self') continue;
		let u;
		try {
			u = new URL(part);
		} catch {
			return null;
		}
		if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.pathname !== '/' || u.search || u.hash || u.username) return null;
		out.push(u.origin);
	}
	return out;
}

/**
 * @param {{ assetOrigin: string, frameAncestors?: string[] }} opts
 * @returns {string} the policy, without reporting directives
 */
export function buildPolicy({ assetOrigin, frameAncestors = ["'self'"] }) {
	let asset = '';
	try {
		asset = new URL(assetOrigin).origin;
	} catch {
		/* config validated it; an unusable value just adds nothing */
	}
	const withAsset = (...srcs) => [...srcs, ...(asset ? [asset] : [])];
	const directives = {
		'default-src': ["'self'"],
		'script-src': [...withAsset("'self'", "'wasm-unsafe-eval'"), ...MODEL_VIEWER_CDNS],
		'style-src': ["'self'", "'unsafe-inline'"],
		'img-src': withAsset("'self'", 'data:', 'blob:'),
		'media-src': withAsset("'self'", 'data:', 'blob:'),
		'font-src': ["'self'", 'data:'],
		'connect-src': [...withAsset("'self'", 'data:', 'blob:'), ...MODEL_VIEWER_CDNS, DRACO_CDN],
		'worker-src': ["'self'", 'blob:'],
		'object-src': ["'none'"],
		'base-uri': ["'self'"],
		'form-action': ["'self'"],
		'frame-ancestors': frameAncestors,
	};
	return Object.entries(directives).map(([k, v]) => `${k} ${[...new Set(v)].join(' ')}`).join('; ');
}

/**
 * Headers for an HTML response.
 * @param {{ csp: string, assetOrigin: string, frameAncestors: string[] }} config
 * @param {string} baseUrl the club's public origin (Reporting-Endpoints wants an absolute URL)
 */
export function cspHeaders(config, baseUrl) {
	const mode = config.csp ?? 'report-only';
	if (mode === 'off') return {};
	const frameAncestors = config.frameAncestors ?? ["'self'"];
	const policy = `${buildPolicy({ assetOrigin: config.assetOrigin, frameAncestors })}; report-uri ${CSP_REPORT_PATH}; report-to csp`;
	const headers = { 'Reporting-Endpoints': `csp="${baseUrl}${CSP_REPORT_PATH}"` };
	if (mode === 'enforce') {
		headers['Content-Security-Policy'] = policy;
	} else {
		headers['Content-Security-Policy-Report-Only'] = policy;
		// Report-only cannot block framing; this one-directive policy does.
		headers['Content-Security-Policy'] = `frame-ancestors ${frameAncestors.join(' ')}`;
	}
	return headers;
}

const DIRECTIVE = /^[a-z-]{1,40}$/;
const clip = (v, n = 300) => (v == null ? undefined : String(v).slice(0, n));

/** Strip query and fragment: report URLs can carry tokens. */
function bare(v) {
	if (v == null || v === '') return undefined;
	const s = String(v);
	try {
		const u = new URL(s);
		return clip(u.origin === 'null' ? u.protocol : u.origin + u.pathname);
	} catch {
		return clip(s.split(/[?#]/)[0], 80);
	}
}

/**
 * Normalise a CSP violation report body (report-uri `application/csp-report`
 * or Reporting API `application/reports+json`) into a list of violations.
 * @param {unknown} parsed
 */
export function parseCspReports(parsed) {
	const items = Array.isArray(parsed) ? parsed : [parsed];
	const out = [];
	for (const item of items.slice(0, 20)) {
		if (!item || typeof item !== 'object') continue;
		let r;
		if (item['csp-report'] && typeof item['csp-report'] === 'object') {
			const c = item['csp-report'];
			r = {
				directive: c['effective-directive'] ?? String(c['violated-directive'] ?? '').split(' ')[0],
				blocked: c['blocked-uri'],
				document: c['document-uri'],
				source: c['source-file'],
				line: c['line-number'],
				disposition: c.disposition,
				sample: c['script-sample'],
			};
		} else if (item.type === 'csp-violation' && item.body && typeof item.body === 'object') {
			const b = item.body;
			r = {
				directive: b.effectiveDirective,
				blocked: b.blockedURL,
				document: b.documentURL ?? item.url,
				source: b.sourceFile,
				line: b.lineNumber,
				disposition: b.disposition,
				sample: b.sample,
			};
		} else {
			continue;
		}
		const directive = DIRECTIVE.test(String(r.directive ?? '')) ? String(r.directive) : 'other';
		const blocked = ['inline', 'eval', 'wasm-eval', 'trusted-types-policy', 'trusted-types-sink'].includes(String(r.blocked)) ? String(r.blocked) : bare(r.blocked);
		out.push({
			directive,
			blocked: blocked ?? 'unknown',
			document: bare(r.document),
			source: bare(r.source),
			line: Number.isInteger(r.line) ? r.line : undefined,
			disposition: r.disposition === 'enforce' || r.disposition === 'report' ? r.disposition : undefined,
			sample: clip(r.sample, 80),
		});
	}
	return out;
}

/**
 * Remembers which violations were already logged so a page that trips the
 * same rule on every load does not flood the log. Each (directive, blocked,
 * source) is logged once per `windowMs`.
 */
export class CspReportLog {
	constructor({ windowMs = 60 * 60 * 1000, maxKeys = 500, now = Date.now } = {}) {
		this.windowMs = windowMs;
		this.maxKeys = maxKeys;
		this.now = now;
		/** @type {Map<string, number>} */
		this.seen = new Map();
	}

	/** True when this violation should be logged now. */
	fresh(v) {
		const key = `${v.directive}|${v.blocked}|${v.source ?? ''}`;
		const t = this.now();
		const last = this.seen.get(key);
		if (last != null && t - last < this.windowMs) return false;
		if (this.seen.size >= this.maxKeys) {
			for (const [k, at] of this.seen) if (t - at >= this.windowMs) this.seen.delete(k);
			if (this.seen.size >= this.maxKeys) this.seen.delete(this.seen.keys().next().value);
		}
		this.seen.delete(key);
		this.seen.set(key, t);
		return true;
	}
}
