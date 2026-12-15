// One JSON object per line on stdout/stderr, the format every log shipper
// (journald, Docker, Loki, Cloud Logging) ingests without a parser.

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

/**
 * @param {{ level?: string, stream?: { write(s: string): unknown }, errStream?: { write(s: string): unknown }, base?: object }} [opts]
 */
export function createLogger({ level = 'info', stream = process.stdout, errStream = process.stderr, base = {} } = {}) {
	const min = LEVELS[level] ?? LEVELS.info;
	const emit = (lvl, msg, fields) => {
		if (LEVELS[lvl] < min) return;
		const line = { ts: new Date().toISOString(), level: lvl, msg, ...base, ...fields };
		const out = LEVELS[lvl] >= LEVELS.warn ? errStream : stream;
		try {
			out.write(JSON.stringify(line, errorReplacer) + '\n');
		} catch {
			/* a closed stdout during shutdown must never crash the server */
		}
	};
	return {
		level,
		debug: (msg, fields) => emit('debug', msg, fields),
		info: (msg, fields) => emit('info', msg, fields),
		warn: (msg, fields) => emit('warn', msg, fields),
		error: (msg, fields) => emit('error', msg, fields),
		child: (extra) => createLogger({ level, stream, errStream, base: { ...base, ...extra } }),
	};
}

// Errors stringify to {} by default; keep the fields an operator needs.
function errorReplacer(_key, value) {
	if (value instanceof Error) {
		return { name: value.name, message: value.message, code: value.code, stack: value.stack?.split('\n').slice(0, 6).join('\n') };
	}
	if (typeof value === 'bigint') return value.toString();
	return value;
}

export const silentLogger = createLogger({ level: 'silent' });
