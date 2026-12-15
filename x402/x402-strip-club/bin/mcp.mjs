#!/usr/bin/env node
// x402 Strip Club MCP server over stdio.
//
//   npx -y -p x402-strip-club x402-strip-club-mcp
//   x402-strip-club-mcp --url https://club.example.com
//
// Which club: --url, else X402_STRIP_CLUB_URL, else http://localhost:8787 when
// a club answers there (checked once at startup), else https://three.ws (the
// original club; real USDC on Solana mainnet).
//
// Paying (optional): X402_STRIP_CLUB_KEYPAIR=/path/agent.json (Solana CLI
// keypair) or SOLANA_PRIVATE_KEY=<base58>. Caps: X402_STRIP_CLUB_MAX_USDC per
// call (default 0.01) and X402_STRIP_CLUB_SESSION_MAX_USDC per session
// (default 0.05). RPC for the blockhash: X402_STRIP_CLUB_RPC_URL or
// SOLANA_RPC_URL, else the network's public endpoint.
//
// stdout carries only JSON-RPC (one message per line); logs go to stderr.

import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

import { createMcpServer, ERR, rpcError } from '../server/mcp/protocol.mjs';
import { createClubClient, createSpendLedger, DEFAULT_MAX_USDC, DEFAULT_SESSION_MAX_USDC, loadPayerFromEnv } from '../server/mcp/tools.mjs';

const LOCAL_URL = 'http://localhost:8787';
const FALLBACK_URL = 'https://three.ws';

const HELP = `x402-strip-club-mcp: MCP server (stdio) for an x402 Strip Club

Usage: x402-strip-club-mcp [--url <club origin>] [--help] [--version]

Club:    --url, or X402_STRIP_CLUB_URL. Default: ${LOCAL_URL} if a club answers
         there, else ${FALLBACK_URL} (the original club, real USDC on mainnet).
Paying:  X402_STRIP_CLUB_KEYPAIR=/path/to/agent.json  or  SOLANA_PRIVATE_KEY=<base58>
         Without a key, tip_dancer returns the x402 payment requirements instead.
Caps:    X402_STRIP_CLUB_MAX_USDC (per call, default ${DEFAULT_MAX_USDC})
         X402_STRIP_CLUB_SESSION_MAX_USDC (per session, default ${DEFAULT_SESSION_MAX_USDC})
RPC:     X402_STRIP_CLUB_RPC_URL or SOLANA_RPC_URL (default: public endpoint)

Docs: https://github.com/nirholas/x402-strip-club/blob/main/docs/mcp.md
`;

const log = (msg) => process.stderr.write(`[x402-strip-club-mcp] ${msg}\n`);

function argValue(args, name) {
	const i = args.findIndex((a) => a === name || a.startsWith(`${name}=`));
	if (i === -1) return null;
	const a = args[i];
	return a.includes('=') ? a.slice(a.indexOf('=') + 1) : args[i + 1] ?? null;
}

async function reachable(url, timeoutMs = 800) {
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), timeoutMs);
	try {
		const res = await fetch(`${url}/api/health`, { signal: ctrl.signal });
		return res.ok;
	} catch {
		return false;
	} finally {
		clearTimeout(timer);
	}
}

/** Resolve the club URL: explicit, else local if alive, else three.ws. */
async function resolveClubUrl({ args = [], env = process.env, probe = reachable } = {}) {
	const explicit = argValue(args, '--url') ?? (String(env.X402_STRIP_CLUB_URL ?? '').trim() || null);
	if (explicit) {
		const u = new URL(explicit);
		if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error(`--url must be http(s), got ${explicit}`);
		return u.origin + u.pathname.replace(/\/+$/, '');
	}
	return (await probe(LOCAL_URL)) ? LOCAL_URL : FALLBACK_URL;
}

async function main() {
	const args = process.argv.slice(2);
	if (args.includes('--help') || args.includes('-h')) {
		process.stdout.write(HELP);
		return;
	}
	if (args.includes('--version') || args.includes('-v')) {
		const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
		process.stdout.write(`${pkg.version}\n`);
		return;
	}

	let payer = null;
	try {
		payer = await loadPayerFromEnv(process.env);
	} catch (err) {
		log(`could not load the payer key: ${err.message}. Continuing without paying.`);
	}
	const spend = createSpendLedger({
		maxUsdc: String(process.env.X402_STRIP_CLUB_MAX_USDC ?? '').trim() || DEFAULT_MAX_USDC,
		sessionMaxUsdc: String(process.env.X402_STRIP_CLUB_SESSION_MAX_USDC ?? '').trim() || DEFAULT_SESSION_MAX_USDC,
	});
	const rpcUrl = String(process.env.X402_STRIP_CLUB_RPC_URL ?? process.env.SOLANA_RPC_URL ?? '').trim() || undefined;

	// Resolve the club in the background so initialize answers immediately.
	const clientPromise = resolveClubUrl({ args }).then((url) => {
		log(`club: ${url}${payer ? `; payer ${payer.publicKey} (caps ${process.env.X402_STRIP_CLUB_MAX_USDC || DEFAULT_MAX_USDC}/call, ${process.env.X402_STRIP_CLUB_SESSION_MAX_USDC || DEFAULT_SESSION_MAX_USDC}/session)` : '; no payer key (read-only + demo tips)'}`);
		return createClubClient({ baseUrl: url });
	});
	clientPromise.catch((err) => log(`bad club URL: ${err.message}`));

	const server = createMcpServer({ clientFor: () => clientPromise, payer, spend, remote: false, rpcUrl, log });

	const write = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
	const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
	let pending = 0;
	let closing = false;
	const maybeExit = () => {
		if (closing && pending === 0) process.exit(0);
	};
	rl.on('line', async (line) => {
		const text = line.trim();
		if (!text) return;
		let msg;
		try {
			msg = JSON.parse(text);
		} catch {
			write(rpcError(null, ERR.PARSE, 'Parse error'));
			return;
		}
		pending++;
		try {
			const out = await server.handleAny(msg);
			if (out !== null) write(out);
		} catch (err) {
			log(`unexpected: ${err?.stack ?? err}`);
		} finally {
			pending--;
			maybeExit();
		}
	});
	rl.on('close', () => {
		closing = true;
		maybeExit();
	});
}

main().catch((err) => {
	log(err?.stack ?? String(err));
	process.exit(1);
});
