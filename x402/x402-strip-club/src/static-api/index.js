// Wire the in-browser API (./api.js) into the page for the static demo build.
//
// Installed by src/main.js before anything else runs when the build was made
// with CLUB_STATIC=1. It patches two globals:
//
//   fetch        same-origin requests under <base>/api/ are answered locally;
//                everything else (GLBs, clips, audio) goes to the network.
//   EventSource  <base>/api/club/tips/stream becomes a local event source fed
//                by this tab and, through BroadcastChannel('x402-strip-club'),
//                by every other tab of the same origin.
//
// Tips persist in localStorage, so the feed and the leaderboard survive a
// reload. Nothing leaves the browser.

import { baseUrl } from '../config.js';
import { createStaticApi, CHANNEL_NAME } from './api.js';

/** @type {ReturnType<typeof createStaticApi> | null} */
let installed = null;

function safeStorage(win) {
	try {
		const s = win.localStorage;
		const k = '__x402_strip_club_probe__';
		s.setItem(k, '1');
		s.removeItem(k);
		return s;
	} catch {
		return undefined; // private mode / blocked storage: api.js falls back to memory
	}
}

function openChannel(win) {
	try {
		return typeof win.BroadcastChannel === 'function' ? new win.BroadcastChannel(CHANNEL_NAME) : null;
	} catch {
		return null;
	}
}

/**
 * Patch window.fetch and window.EventSource. Idempotent.
 * @param {{ win?: Window & typeof globalThis, version?: string }} [opts]
 */
export function installStaticApi({ win = window, version = '0.0.0' } = {}) {
	if (installed) return installed;
	const api = createStaticApi({
		storage: safeStorage(win),
		channel: openChannel(win),
		version,
	});
	installed = api;

	const apiRoot = new URL('api/', baseUrl());
	const streamUrl = new URL('api/club/tips/stream', baseUrl());

	/** Route below /api/ when `url` is one of ours, else null. */
	const routeOf = (url) => {
		let u;
		try { u = new URL(url, win.document?.baseURI || win.location.href); } catch { return null; }
		if (u.origin !== apiRoot.origin || !u.pathname.startsWith(apiRoot.pathname)) return null;
		return u.pathname.slice(apiRoot.pathname.length);
	};

	const nativeFetch = win.fetch.bind(win);
	win.fetch = function staticApiFetch(input, init) {
		const raw = input instanceof Request ? input.url : String(input?.href ?? input);
		const route = routeOf(raw);
		if (route == null) return nativeFetch(input, init);
		const abs = new URL(raw, win.document?.baseURI || win.location.href).href;
		const req = input instanceof Request ? new Request(input, init) : new Request(abs, init);
		if (req.signal?.aborted) return Promise.reject(req.signal.reason ?? new DOMException('Aborted', 'AbortError'));
		return api.handle(req, route);
	};

	const NativeEventSource = win.EventSource;
	class LocalEventSource extends EventTarget {
		static CONNECTING = 0;
		static OPEN = 1;
		static CLOSED = 2;

		constructor(url, opts) {
			const abs = new URL(String(url), win.document?.baseURI || win.location.href);
			if (abs.origin !== streamUrl.origin || abs.pathname !== streamUrl.pathname) {
				if (typeof NativeEventSource === 'function') return new NativeEventSource(url, opts);
			}
			super();
			this.url = abs.href;
			this.withCredentials = false;
			this.readyState = 0;
			this.onopen = null;
			this.onmessage = null;
			this.onerror = null;
			this._unsub = null;
			// Open on the next task, like a real stream, so listeners attached
			// right after construction see `open` and `hello`.
			setTimeout(() => {
				if (this.readyState === 2) return;
				this.readyState = 1;
				this._fire('open');
				this._fire('hello', { ts: new Date().toISOString() });
				this._fire('presence', { count: api.presenceCount() });
				this._unsub = api.subscribe((event, data) => this._fire(event, data));
			}, 0);
		}

		_fire(type, data) {
			if (this.readyState === 2) return;
			const ev = type === 'open' || type === 'error'
				? new Event(type)
				: new MessageEvent(type, { data: JSON.stringify(data), origin: win.location.origin });
			this.dispatchEvent(ev);
			const handler = type === 'open' ? this.onopen : type === 'error' ? this.onerror : type === 'message' ? this.onmessage : null;
			if (typeof handler === 'function') {
				try { handler.call(this, ev); } catch (err) { setTimeout(() => { throw err; }); }
			}
		}

		close() {
			this.readyState = 2;
			this._unsub?.();
			this._unsub = null;
		}
	}
	win.EventSource = LocalEventSource;
	return api;
}
