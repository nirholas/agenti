#!/usr/bin/env node
// x402 Strip Club server.
//
//   npx x402-strip-club                       demo mode on :8787
//   CLUB_PAYMENTS=x402 CLUB_PAY_TO=... npm start
//
// Reads the environment (and ./.env when present, without overriding
// variables already set), opens the store, serves the API and, when dist/
// exists, the built client. SIGTERM / SIGINT drain connections and exit.

import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';

import { createApp } from './app.mjs';
import { ConfigError, loadConfig } from './config.mjs';
import { createLogger } from './log.mjs';
import { createSolanaRpc, redactUrl } from './solana.mjs';
import { createStore } from './store/index.mjs';
import { SETTLE_DEFAULTS } from './x402/settle.mjs';
import { ataOf } from './x402/verify.mjs';

const USAGE = `x402 Strip Club server

Usage: x402-strip-club [--help] [--version]
       x402-strip-club mcp [--url <club>]   stdio MCP server (x402-strip-club-mcp)

Configured with environment variables (or a .env file in the working
directory). With nothing set it runs in demo mode on port 8787.

  PORT, HOST                 where to listen (8787, 0.0.0.0)
  CLUB_PAYMENTS              demo | x402
  SOLANA_NETWORK             mainnet | devnet
  CLUB_PAY_TO                wallet that receives USDC (required for x402)
  SOLANA_RPC_URL             your RPC endpoint
  CLUB_TIP_PRICE             USDC per dance (0.001)
  CLUB_COVER_PRICE           USDC cover (0.01, 0 = free door)
  CLUB_FEE_PAYER_KEY         keypair file that sponsors network fees
  DATABASE_URL               Postgres; unset = in memory
  CLUB_NAME, CLUB_DANCERS    branding ("x402 Strip Club", "Nyx,Ari,Sable")

Full reference: docs/configuration.md
`;

// Long enough for a payment mid-settlement to confirm (SETTLE_DEFAULTS.timeoutMs)
// rather than be cut off after the buyer's transaction was sent. Give the
// process manager at least this much (docker compose stop_grace_period,
// systemd TimeoutStopSec) or it kills the process first.
const SHUTDOWN_GRACE_MS = SETTLE_DEFAULTS.timeoutMs + 10_000;

async function main() {
	const args = process.argv.slice(2);
	if (args.includes('--help') || args.includes('-h')) {
		process.stdout.write(USAGE);
		return;
	}
	if (args.includes('--version') || args.includes('-v')) {
		process.stdout.write(`${loadConfig({}).version}\n`);
		return;
	}

	const envFile = resolve(process.cwd(), '.env');
	if (existsSync(envFile) && typeof process.loadEnvFile === 'function') {
		try {
			process.loadEnvFile(envFile);
		} catch (err) {
			process.stderr.write(`Could not read ${envFile}: ${err.message}\n`);
			process.exit(1);
		}
	}

	let config;
	try {
		config = loadConfig(process.env);
	} catch (err) {
		if (err instanceof ConfigError) {
			process.stderr.write(`\nThe club cannot start: the configuration has ${err.problems.length === 1 ? 'a problem' : `${err.problems.length} problems`}.\n\n`);
			for (const p of err.problems) process.stderr.write(`  - ${p}\n`);
			process.stderr.write('\nSee docs/configuration.md or .env.example.\n\n');
			process.exit(1);
		}
		throw err;
	}
	const logger = createLogger({ level: config.logLevel });
	const store = await createStore(config, { logger });
	try {
		await store.init();
	} catch (err) {
		logger.error('could not open the store', { store: store.kind, err });
		process.exit(1);
	}

	const solana = createSolanaRpc({ url: config.rpcUrl });
	const app = createApp({ config, store, logger, solana });
	const server = createServer((req, res) => {
		app.handle(req, res).catch((err) => {
			logger.error('request crashed', { err });
			if (!res.headersSent) res.writeHead(500);
			res.end();
		});
	});
	// Proxies keep idle upstream connections ~60s; outlive them so a reused
	// socket is never closed under a request.
	server.keepAliveTimeout = 65_000;
	server.headersTimeout = 66_000;
	server.requestTimeout = 120_000;

	await new Promise((resolveListen, rejectListen) => {
		server.once('error', rejectListen);
		server.listen(config.port, config.host, () => {
			server.off('error', rejectListen);
			resolveListen();
		});
	}).catch((err) => {
		logger.error(err.code === 'EADDRINUSE' ? `port ${config.port} is already in use (set PORT)` : 'could not listen', { err });
		process.exit(1);
	});

	const addr = server.address();
	const port = typeof addr === 'object' && addr ? addr.port : config.port;
	logger.info('club open', {
		url: `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${port}`,
		name: config.name,
		payments: config.payments,
		network: config.network,
		store: store.kind,
		client: app.staticEnabled ? 'dist/' : 'none (API only; run npm run build, or npm run dev)',
		feeSponsor: config.feePayer?.publicKey ?? null,
		version: config.version,
	});
	if (config.payments === 'x402') {
		if (store.kind === 'memory') {
			logger.warn('x402 payments with the in-memory store: replay protection lives in this process only. Run exactly one instance, and know that a restart forgets which payments were settled (set DATABASE_URL for production)');
		}
		if (!config.publicUrl) {
			logger.warn('CLUB_PUBLIC_URL is not set: payment requirements and discovery documents take their URLs from the request Host header. Set it to the public https origin');
		}
		preflight(config, solana, logger);
	}

	let stopping = false;
	const shutdown = async (signal) => {
		if (stopping) return;
		stopping = true;
		logger.info('shutting down', { signal });
		const force = setTimeout(() => {
			logger.warn('forced exit: connections did not drain in time');
			process.exit(1);
		}, SHUTDOWN_GRACE_MS);
		force.unref();
		app.close(); // ends SSE streams so server.close can finish
		server.close();
		server.closeIdleConnections?.();
		await new Promise((r) => server.once('close', r));
		try {
			await store.close();
		} catch (err) {
			logger.warn('store close failed', { err });
		}
		clearTimeout(force);
		process.exit(0);
	};
	process.on('SIGTERM', () => shutdown('SIGTERM'));
	process.on('SIGINT', () => shutdown('SIGINT'));
}

/**
 * Checks that only warn: a misconfigured wallet or RPC should be loud in the
 * logs, but the room (and demo-free routes) can still serve.
 */
async function preflight(config, solana, logger) {
	try {
		const ata = ataOf(config.payTo, config.usdcMint);
		const account = await solana.getAccountInfo(ata);
		if (!account) {
			logger.warn('CLUB_PAY_TO has no USDC token account yet; payments will fail until it exists (receive any USDC once to create it)', { payTo: config.payTo, ata });
		}
		if (config.feePayer) {
			const lamports = await solana.getBalance(config.feePayer.publicKey);
			if (lamports < 5_000_000) {
				logger.warn('the fee payer is low on SOL; sponsored payments fail when it runs dry', { feePayer: config.feePayer.publicKey, sol: lamports / 1e9 });
			}
		}
	} catch (err) {
		logger.warn('could not reach SOLANA_RPC_URL at startup; payments will fail until it answers', { rpc: redactUrl(config.rpcUrl), err: err.message });
	}
}

main().catch((err) => {
	process.stderr.write(`${err?.stack ?? err}\n`);
	process.exit(1);
});
