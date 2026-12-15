// Server-Sent Events hub for /api/club/tips/stream.
//
// One hub per app: the store's tip subscription (in-process emitter, or
// Postgres LISTEN/NOTIFY shared by every instance) feeds `broadcast`, which
// fans each event out to every open connection. Connections are capped
// globally and per IP so one client cannot pin thousands of sockets.

import { CORS_HEADERS } from './http.mjs';

/** Unsent bytes a stream may hold before the client counts as gone. */
export const MAX_BUFFERED_BYTES = 256 * 1024;

const SSE_HEADERS = {
	'Content-Type': 'text/event-stream; charset=utf-8',
	'Cache-Control': 'no-cache, no-transform',
	Connection: 'keep-alive',
	// nginx (and some CDNs) buffer proxied responses unless told not to, which
	// would hold every frame until the connection closes.
	'X-Accel-Buffering': 'no',
	'X-Content-Type-Options': 'nosniff',
	...CORS_HEADERS,
};

export class SseHub {
	/**
	 * @param {{ heartbeatMs?: number, maxClients?: number, maxPerIp?: number }} [opts]
	 */
	constructor({ heartbeatMs = 15_000, maxClients = 5_000, maxPerIp = 16 } = {}) {
		this.maxClients = maxClients;
		this.maxPerIp = maxPerIp;
		/** @type {Set<{ res: import('node:http').ServerResponse, ip: string }>} */
		this.clients = new Set();
		this.closed = false;
		// One timer for every connection instead of one per connection.
		this.heartbeat = setInterval(() => this.#writeAll(':hb\n\n'), heartbeatMs);
		this.heartbeat.unref?.();
	}

	get size() {
		return this.clients.size;
	}

	/** Can this IP open another stream? */
	admits(ip) {
		if (this.closed || this.clients.size >= this.maxClients) return false;
		let n = 0;
		for (const c of this.clients) if (c.ip === ip) n++;
		return n < this.maxPerIp;
	}

	/**
	 * Take over the response as an event stream. The caller has already
	 * checked `admits`.
	 * @param {import('node:http').IncomingMessage} req
	 * @param {import('node:http').ServerResponse} res
	 * @param {string} ip
	 * @param {Array<[string, unknown]>} [initial] events written right after the headers
	 */
	open(req, res, ip, initial = []) {
		res.writeHead(200, SSE_HEADERS);
		// Tell EventSource how long to wait before reconnecting after a drop.
		res.write('retry: 3000\n\n');
		const client = { res, ip };
		for (const [event, data] of initial) res.write(frame(event, data));
		this.clients.add(client);
		const drop = () => this.clients.delete(client);
		req.on('close', drop);
		res.on('close', drop);
		res.on('error', drop);
	}

	/** @param {string} event @param {unknown} data */
	broadcast(event, data) {
		this.#writeAll(frame(event, data));
	}

	#writeAll(chunk) {
		for (const c of this.clients) {
			if (c.res.writableEnded || c.res.destroyed) {
				this.clients.delete(c);
				continue;
			}
			// A client that stopped reading would make the server buffer every
			// event for it indefinitely; drop it, EventSource reconnects.
			if (c.res.writableLength > MAX_BUFFERED_BYTES) {
				this.clients.delete(c);
				c.res.destroy();
				continue;
			}
			try {
				c.res.write(chunk);
			} catch {
				this.clients.delete(c);
			}
		}
	}

	/** End every stream (graceful shutdown); clients reconnect elsewhere. */
	close() {
		this.closed = true;
		clearInterval(this.heartbeat);
		for (const c of this.clients) {
			try {
				c.res.end();
			} catch {
				/* already gone */
			}
		}
		this.clients.clear();
	}
}

function frame(event, data) {
	return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}
