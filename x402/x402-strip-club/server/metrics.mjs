// Prometheus text exposition (format 0.0.4) without a client library: a few
// counters and gauges are all the club needs.

const HELP = {
	tips_total: ['counter', 'Dance tips recorded by this instance.'],
	payments_settled_total: ['counter', 'x402 payments verified and confirmed on chain.'],
	payments_failed_total: ['counter', 'x402 payment attempts rejected or failed, by reason.'],
	payments_uncollected_total: ['counter', 'Timed-out x402 payments later seen landed whose buyer had not collected the resource.'],
	http_requests_total: ['counter', 'HTTP requests by route and status.'],
	sse_clients: ['gauge', 'Open live tip stream connections.'],
	presence_viewers: ['gauge', 'Viewers currently counted in the room.'],
	csp_reports_total: ['counter', 'Content-Security-Policy violation reports received, by directive.'],
};

const escape = (v) => String(v).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');

export class Metrics {
	constructor() {
		/** @type {Map<string, Map<string, number>>} metric → serialized labels → value */
		this.counters = new Map();
		/** @type {Map<string, () => number>} */
		this.gauges = new Map();
		for (const [name, [type]] of Object.entries(HELP)) if (type === 'counter') this.counters.set(name, new Map());
		// Counters with no labels still show 0 rather than vanishing.
		for (const name of ['tips_total', 'payments_settled_total']) this.counters.get(name).set('', 0);
	}

	/** @param {string} name @param {Record<string,string|number>} [labels] */
	inc(name, labels = {}, by = 1) {
		let series = this.counters.get(name);
		if (!series) this.counters.set(name, (series = new Map()));
		const key = Object.entries(labels).map(([k, v]) => `${k}="${escape(v)}"`).join(',');
		series.set(key, (series.get(key) ?? 0) + by);
	}

	/** Gauges are read lazily at scrape time from whoever owns the number. */
	gauge(name, read) {
		this.gauges.set(name, read);
	}

	/** Value of a counter series, for tests. */
	get(name, labels = {}) {
		const key = Object.entries(labels).map(([k, v]) => `${k}="${escape(v)}"`).join(',');
		return this.counters.get(name)?.get(key) ?? 0;
	}

	render() {
		const lines = [];
		const head = (name, fallbackType) => {
			const [type, help] = HELP[name] ?? [fallbackType, name];
			lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`);
		};
		for (const [name, series] of this.counters) {
			head(name, 'counter');
			for (const [labels, value] of series) lines.push(`${name}${labels ? `{${labels}}` : ''} ${value}`);
		}
		for (const [name, read] of this.gauges) {
			head(name, 'gauge');
			let v = 0;
			try {
				v = Number(read()) || 0;
			} catch {
				/* a gauge owner mid-shutdown reads as 0 */
			}
			lines.push(`${name} ${v}`);
		}
		return lines.join('\n') + '\n';
	}
}
