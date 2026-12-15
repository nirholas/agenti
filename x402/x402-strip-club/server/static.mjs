// Serves the built client (dist/) in production.
//
//   /assets/*            Vite's content-hashed files: cached for a year, immutable
//   index.html, SPA      no-cache, so a deploy is picked up on the next load
//   everything else      an hour, revalidated with ETag / Last-Modified
//
// Text responses are compressed (brotli or gzip, whichever the client takes)
// and the compressed bytes are cached in memory per file version. A
// precompressed sibling (file.br / file.gz) is used when present. Single byte
// ranges are honoured for uncompressed responses (audio seeking).
//
// Requests for an extension-less path that is not a file fall back to
// index.html; a missing file with an extension is a real 404, so a stale
// chunk URL never gets HTML back with a 200.

import { createReadStream } from 'node:fs';
import { stat, readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { brotliCompress, gzip, constants as zlibConstants } from 'node:zlib';
import { promisify } from 'node:util';

const brotli = promisify(brotliCompress);
const gz = promisify(gzip);

export const CONTENT_TYPES = Object.freeze({
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.map': 'application/json; charset=utf-8',
	'.webmanifest': 'application/manifest+json; charset=utf-8',
	'.txt': 'text/plain; charset=utf-8',
	'.md': 'text/markdown; charset=utf-8',
	'.xml': 'application/xml; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.webp': 'image/webp',
	'.avif': 'image/avif',
	'.ico': 'image/x-icon',
	'.ktx2': 'image/ktx2',
	'.hdr': 'image/vnd.radiance',
	'.exr': 'image/x-exr',
	'.glb': 'model/gltf-binary',
	'.gltf': 'model/gltf+json',
	'.bin': 'application/octet-stream',
	'.wasm': 'application/wasm',
	'.mp3': 'audio/mpeg',
	'.ogg': 'audio/ogg',
	'.wav': 'audio/wav',
	'.m4a': 'audio/mp4',
	'.mp4': 'video/mp4',
	'.webm': 'video/webm',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
	'.ttf': 'font/ttf',
	'.otf': 'font/otf',
	'.vrma': 'application/octet-stream',
	'.fbx': 'application/octet-stream',
	'.pdf': 'application/pdf',
});

const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.map', '.webmanifest', '.txt', '.md', '.xml', '.svg', '.gltf', '.wasm', '.hdr']);
const MIN_COMPRESS_BYTES = 1024;
const MAX_COMPRESS_BYTES = 16 * 1024 * 1024;
const CACHE_BUDGET_BYTES = 64 * 1024 * 1024;

const SECURITY_HEADERS = {
	'X-Content-Type-Options': 'nosniff',
	'Referrer-Policy': 'strict-origin-when-cross-origin',
};

function cacheControl(rel) {
	if (rel.startsWith('assets/')) return 'public, max-age=31536000, immutable';
	if (rel.endsWith('.html')) return 'no-cache';
	return 'public, max-age=3600';
}

function pickEncoding(header) {
	const accepts = String(header ?? '').toLowerCase();
	const ok = (name) => new RegExp(`(^|[,\\s])${name}(?!;q=0(\\.0+)?(\\s|,|$))`).test(accepts);
	if (ok('br')) return 'br';
	if (ok('gzip')) return 'gzip';
	return null;
}

/**
 * @param {{ root: string, logger?: any, htmlHeaders?: (req: import('node:http').IncomingMessage) => Record<string, string> }} opts
 *   htmlHeaders adds per-request headers to HTML responses (the Content-Security-Policy)
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, pathname: string) => Promise<boolean>}
 *   resolves false when nothing was served (caller answers 404)
 */
export function createStaticHandler({ root, logger = null, htmlHeaders = null }) {
	const base = normalize(root + sep);
	/** @type {Map<string, Buffer>} key: path|mtime|encoding */
	const compressed = new Map();
	let cachedBytes = 0;

	async function fileAt(rel) {
		const abs = normalize(join(base, rel));
		if (!abs.startsWith(base)) return null;
		try {
			const st = await stat(abs);
			return st.isFile() ? { abs, st } : null;
		} catch {
			return null;
		}
	}

	async function compressedBody(abs, st, encoding) {
		const key = `${abs}|${st.mtimeMs}|${encoding}`;
		const hit = compressed.get(key);
		if (hit) return hit;
		// A build step may have written file.br / file.gz already.
		const pre = await fileAt(abs.slice(base.length) + (encoding === 'br' ? '.br' : '.gz'));
		let body;
		if (pre && pre.st.mtimeMs >= st.mtimeMs) {
			body = await readFile(pre.abs);
		} else {
			const raw = await readFile(abs);
			body = encoding === 'br'
				? await brotli(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5, [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.length } })
				: await gz(raw, { level: 6 });
		}
		if (body.length + cachedBytes > CACHE_BUDGET_BYTES) {
			compressed.clear();
			cachedBytes = 0;
		}
		compressed.set(key, body);
		cachedBytes += body.length;
		return body;
	}

	return async function serve(req, res, pathname) {
		if (req.method !== 'GET' && req.method !== 'HEAD') return false;
		let rel;
		try {
			rel = decodeURIComponent(pathname).replace(/^\/+/, '');
		} catch {
			return false;
		}
		if (rel.includes('\0')) return false;
		if (rel === '' || rel.endsWith('/')) rel += 'index.html';
		// Dotfiles (.env, .git) are never served even if a build copied them.
		if (rel.split('/').some((seg) => seg.startsWith('.') && seg !== '.well-known')) return false;

		let found = await fileAt(rel);
		if (!found && !extname(rel)) {
			const accept = String(req.headers.accept ?? '');
			if (!accept || accept.includes('text/html') || accept.includes('*/*')) {
				rel = 'index.html';
				found = await fileAt(rel);
			}
		}
		if (!found) return false;
		const { abs, st } = found;
		const ext = extname(abs).toLowerCase();
		const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
		const headers = {
			...SECURITY_HEADERS,
			'Content-Type': CONTENT_TYPES[ext] ?? 'application/octet-stream',
			'Cache-Control': cacheControl(rel),
			'Last-Modified': st.mtime.toUTCString(),
			ETag: etag,
			Vary: 'Accept-Encoding',
		};
		// Assets are fetched cross-origin by embeds and the static demo; harmless for a public site.
		headers['Access-Control-Allow-Origin'] = '*';
		if (ext === '.html' && htmlHeaders) Object.assign(headers, htmlHeaders(req));

		const inm = req.headers['if-none-match'];
		const ims = req.headers['if-modified-since'];
		if ((inm && inm.split(',').map((s) => s.trim()).includes(etag)) || (!inm && ims && Date.parse(ims) >= Math.floor(st.mtimeMs / 1000) * 1000)) {
			res.writeHead(304, { ETag: etag, 'Cache-Control': headers['Cache-Control'], Vary: 'Accept-Encoding' });
			res.end();
			return true;
		}

		const encoding = COMPRESSIBLE.has(ext) && st.size >= MIN_COMPRESS_BYTES && st.size <= MAX_COMPRESS_BYTES ? pickEncoding(req.headers['accept-encoding']) : null;
		if (encoding) {
			try {
				const body = await compressedBody(abs, st, encoding);
				res.writeHead(200, { ...headers, 'Content-Encoding': encoding, 'Content-Length': body.length });
				res.end(req.method === 'HEAD' ? undefined : body);
				return true;
			} catch (err) {
				logger?.warn?.('static compression failed, sending identity', { file: rel, err: err.message });
			}
		}

		headers['Accept-Ranges'] = 'bytes';
		const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? '').trim());
		if (range && (range[1] || range[2])) {
			let start = range[1] ? Number(range[1]) : st.size - Number(range[2]);
			let end = range[1] && range[2] ? Number(range[2]) : st.size - 1;
			start = Math.max(0, start);
			end = Math.min(end, st.size - 1);
			if (start > end || start >= st.size) {
				res.writeHead(416, { ...headers, 'Content-Range': `bytes */${st.size}` });
				res.end();
				return true;
			}
			res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
			if (req.method === 'HEAD') res.end();
			else pipe(createReadStream(abs, { start, end }), res);
			return true;
		}
		res.writeHead(200, { ...headers, 'Content-Length': st.size });
		if (req.method === 'HEAD') res.end();
		else pipe(createReadStream(abs), res);
		return true;
	};
}

function pipe(stream, res) {
	stream.on('error', () => res.destroy());
	res.on('close', () => stream.destroy());
	stream.pipe(res);
}
