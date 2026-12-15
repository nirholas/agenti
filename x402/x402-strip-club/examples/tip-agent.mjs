#!/usr/bin/env node
// Tip a dancer from a script, the way an AI agent pays: ask, read the 402,
// pay exactly that, ask again with the proof.
//
// Usage:
//   node examples/tip-agent.mjs --url http://localhost:8787 --dancer 1 --dance rumba --dry-run
//   node examples/tip-agent.mjs --url http://localhost:8787 --keypair ./agent.json --dancer 1 --dance rumba
//   node examples/tip-agent.mjs --url https://club.example.com --keypair ./agent.json --cover
//
// Options:
//   --url <origin>       the club (default http://localhost:8787)
//   --dancer <1|2|3>     stage slot (default 1)
//   --dance <style>      hiphop, rumba, silly, thriller, capoeira, offabean, twerk, spin, climb, combo (default rumba)
//   --cover              pay the cover charge (/api/x402/club-cover) instead of a dance
//   --keypair <file>     Solana CLI keypair JSON (a 64-number array) of the paying wallet
//   --max-usdc <n>       refuse to pay more than this (default 0.05)
//   --rpc <url>          Solana RPC for the blockhash (default: the network's public RPC)
//   --use-checkout       let the club build the transaction (POST /api/x402-checkout) instead of building it here
//   --dry-run            print the price and stop; nothing is signed
//
// Without --use-checkout the script needs nothing from the club but the 402,
// so it works against any x402 v2 server that takes the Solana `exact` scheme.
// In demo mode the first request already returns the ticket and nothing is paid.
// See docs/tutorials/03-tip-from-an-ai-agent.md.

import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import {
	ComputeBudgetProgram,
	Connection,
	Keypair,
	PublicKey,
	TransactionMessage,
	VersionedTransaction,
} from '@solana/web3.js';
import { createTransferCheckedInstruction, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from '@solana/spl-token';

// Circle's USDC mint per network. The script only ever pays in these: the
// 402's `extra.name` is the club's own label and proves nothing.
const NETWORKS = {
	'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp': { name: 'mainnet', usdc: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', rpc: 'https://api.mainnet-beta.solana.com', explorer: (s) => `https://solscan.io/tx/${s}` },
	'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1': { name: 'devnet', usdc: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU', rpc: 'https://api.devnet.solana.com', explorer: (s) => `https://solscan.io/tx/${s}?cluster=devnet` },
};
const USDC_DECIMALS = 6;
// Names this client as an agent, so the club counts its tips as agent tips.
const USER_AGENT = 'x402-strip-club-agent (examples/tip-agent.mjs)';

const { values: opts } = parseArgs({
	options: {
		url: { type: 'string', default: 'http://localhost:8787' },
		dancer: { type: 'string', default: '1' },
		dance: { type: 'string', default: 'rumba' },
		cover: { type: 'boolean', default: false },
		keypair: { type: 'string' },
		'max-usdc': { type: 'string', default: '0.05' },
		rpc: { type: 'string' },
		'use-checkout': { type: 'boolean', default: false },
		'dry-run': { type: 'boolean', default: false },
		help: { type: 'boolean', short: 'h', default: false },
	},
});

if (opts.help) {
	console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
	process.exit(0);
}

const b64json = (value) => Buffer.from(JSON.stringify(value)).toString('base64');
const unb64json = (value) => JSON.parse(Buffer.from(value, 'base64').toString('utf8'));
const usdc = (atomics, decimals = 6) => (Number(atomics) / 10 ** decimals).toFixed(decimals).replace(/0+$/, '').replace(/\.$/, '');

function die(message) {
	console.error(`error: ${message}`);
	process.exit(1);
}

async function main() {
	const origin = opts.url.replace(/\/+$/, '');
	const resource = opts.cover
		? `${origin}/api/x402/club-cover`
		: `${origin}/api/x402/dance-tip?dancer=${encodeURIComponent(opts.dancer)}&dance=${encodeURIComponent(opts.dance)}`;

	// A dry run must not book anything: in demo mode (or on a free door) the
	// paid route answers 200 and books, so ask the club's config first. Hosts
	// without /api/club/config fall through to the GET, which in x402 mode
	// only returns the 402 quote.
	if (opts['dry-run']) {
		const cfg = await fetch(`${origin}/api/club/config`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
		const price = cfg?.prices?.[opts.cover ? 'cover' : 'tip'];
		if (cfg && (cfg.payments !== 'x402' || price === '0')) {
			console.log(cfg.payments !== 'x402' ? 'Demo mode: tips are free; nothing would be paid.' : 'This resource is free right now; nothing would be paid.');
			return console.log('--dry-run: nothing booked, nothing signed.');
		}
	}

	// 1. Ask. A free resource (demo mode, free door) answers right away.
	console.log(`GET ${resource}`);
	const first = await fetch(resource, { headers: { 'user-agent': USER_AGENT } });
	if (first.ok) {
		const body = await first.json();
		console.log(body.demo ? '\nDemo mode: nothing was paid.' : '\nFree: nothing was paid.');
		console.log(JSON.stringify(body, null, 2));
		return;
	}
	if (first.status !== 402) die(`expected 402 Payment Required, got ${first.status}: ${await first.text()}`);

	// 2. Read the price.
	const header = first.headers.get('payment-required');
	const required = header ? unb64json(header) : await first.json();
	const accept = required.accepts?.find((a) => a?.scheme === 'exact' && NETWORKS[a.network]?.usdc === a.asset
		&& (a.extra?.decimals == null || Number(a.extra.decimals) === USDC_DECIMALS) && /^\d{1,20}$/.test(String(a.amount)));
	if (!accept) die(`no Solana "exact" USDC option in accepts: ${JSON.stringify(required.accepts)}`);
	const net = NETWORKS[accept.network];
	const decimals = USDC_DECIMALS;
	console.log(`\n402: ${required.resource?.description ?? resource}`);
	console.log(`  price     ${usdc(accept.amount, decimals)} USDC (${accept.amount} atomics)`);
	console.log(`  network   ${net.name} (${accept.network})`);
	console.log(`  pay to    ${accept.payTo}`);
	console.log(`  asset     ${accept.asset}`);
	console.log(`  fees      ${accept.extra?.feePayer ? `sponsored by ${accept.extra.feePayer}` : 'paid by you (a few thousand lamports of SOL)'}`);
	if (opts['dry-run']) return console.log('\n--dry-run: nothing signed.');

	if (!(Number(opts['max-usdc']) >= 0)) die(`--max-usdc must be a number, got ${opts['max-usdc']}`);
	if (Number(accept.amount) / 10 ** decimals > Number(opts['max-usdc'])) {
		die(`the price is above --max-usdc ${opts['max-usdc']}; refusing to pay`);
	}
	if (!opts.keypair) die('--keypair <file> is required to pay (or use --dry-run)');
	let agent;
	try {
		agent = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(opts.keypair, 'utf8'))));
	} catch (err) {
		die(`could not read a Solana keypair from ${opts.keypair}: ${err.message}`);
	}
	console.log(`  payer     ${agent.publicKey.toBase58()}`);

	// 3. Build and sign the transfer.
	const xPayment = opts['use-checkout']
		? await payViaCheckout(origin, accept, agent, resource)
		: await buildPayment(accept, agent, resource, opts.rpc ?? net.rpc);

	// 4. Ask again with the proof. While the club does not know the outcome
	// yet (retrySamePayment, payment_in_progress, a dropped connection), send
	// the SAME payment again: signing a new one would pay twice if both land.
	console.log('\nSending payment...');
	const send = () => fetch(resource, { headers: { 'PAYMENT-SIGNATURE': xPayment, 'user-agent': USER_AGENT } })
		.then(async (res) => ({ res, body: await res.json().catch(() => ({})) }))
		.catch(() => null);
	const unknown = (r) => !r || r.body.retrySamePayment === true || r.body.error === 'payment_in_progress';
	let answer = await send();
	for (let i = 0; i < 6 && unknown(answer); i++) {
		const wait = Math.min(Number(answer?.res.headers.get('retry-after')) || 2, 10);
		console.log(`  not settled yet (${answer?.body.error ?? 'no answer'}); asking again with the same payment in ${wait}s`);
		await new Promise((r) => setTimeout(r, wait * 1000));
		answer = await send();
	}
	if (unknown(answer)) {
		die('the payment was sent but its outcome is still unknown. Do not pay again; check the club\'s recent tips (GET /api/club/tips) in a minute.');
	}
	const { res: paid, body } = answer;
	if (!paid.ok) die(`payment refused (${paid.status}): ${body.error ?? ''} ${body.message ?? ''}`.trim());
	const receiptHeader = paid.headers.get('payment-response') ?? paid.headers.get('x-payment-response');
	const receipt = receiptHeader ? unb64json(receiptHeader) : null;
	console.log(JSON.stringify(body, null, 2));
	if (receipt?.transaction) console.log(`\nPaid. Transaction: ${net.explorer(receipt.transaction)}`);
}

/** Build the x402 `exact` SVM transaction here: compute budget + one TransferChecked. */
async function buildPayment(accept, agent, resourceUrl, rpcUrl) {
	const connection = new Connection(rpcUrl, 'confirmed');
	const mint = new PublicKey(accept.asset);
	const tokenProgram = TOKEN_PROGRAM_ID; // Circle's USDC is a classic SPL Token mint
	const source = getAssociatedTokenAddressSync(mint, agent.publicKey, false, tokenProgram);
	const destination = getAssociatedTokenAddressSync(mint, new PublicKey(accept.payTo), true, tokenProgram);
	const feePayer = accept.extra?.feePayer ? new PublicKey(accept.extra.feePayer) : agent.publicKey;
	const { blockhash } = await connection.getLatestBlockhash('confirmed');
	const message = new TransactionMessage({
		payerKey: feePayer,
		recentBlockhash: blockhash,
		instructions: [
			// Random jitter keeps two identical tips in one blockhash from being
			// the same transaction (which the chain and the club treat as one payment).
			ComputeBudgetProgram.setComputeUnitLimit({ units: 20_000 + Math.floor(Math.random() * 10_000) }),
			ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1_000 + Math.floor(Math.random() * 1_000) }),
			createTransferCheckedInstruction(source, mint, destination, agent.publicKey, BigInt(accept.amount), USDC_DECIMALS, [], tokenProgram),
		],
	}).compileToV0Message();
	const tx = new VersionedTransaction(message);
	tx.sign([agent]); // a sponsor's fee-payer slot stays empty; the server co-signs
	return b64json({
		x402Version: 2,
		scheme: 'exact',
		network: accept.network,
		resource: { url: resourceUrl },
		accepted: accept,
		payload: { transaction: Buffer.from(tx.serialize()).toString('base64') },
	});
}

/** Let the club build the transaction (what the browser checkout does). */
async function payViaCheckout(origin, accept, agent, resourceUrl) {
	const post = async (action, body) => {
		const res = await fetch(`${origin}/api/x402-checkout?action=${action}`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body),
		});
		const json = await res.json();
		if (!res.ok) die(`checkout ${action} failed (${res.status}): ${json.error} ${json.message ?? ''}`);
		return json;
	};
	const prepared = await post('prepare', { accept, buyer: agent.publicKey.toBase58() });
	const tx = VersionedTransaction.deserialize(Buffer.from(prepared.tx_base64, 'base64'));
	tx.sign([agent]);
	const signed = Buffer.from(tx.serialize()).toString('base64');
	// Never hand over a transaction someone else built without reading it: run
	// the club's own verifier on it (only compute budget + one USDC transfer of
	// exactly the price to payTo, signed by this agent, fee payer as quoted).
	// Signing alone sends nothing; this check decides whether it leaves.
	const { verifyTransaction } = await import('../server/x402/verify.mjs');
	let checked;
	try {
		checked = verifyTransaction(new Uint8Array(Buffer.from(signed, 'base64')), {
			accept,
			feePayer: accept.extra?.feePayer ? { publicKey: accept.extra.feePayer } : null,
		});
	} catch (err) {
		die(`the club prepared a transaction this agent will not sign off on: ${err.message}`);
	}
	if (checked.payer !== agent.publicKey.toBase58()) die('the prepared transaction is not paid by this agent');
	const { x_payment } = await post('encode', { accept, signed_tx_base64: signed, resource_url: resourceUrl });
	if (unb64json(x_payment)?.payload?.transaction !== signed) die('the club wrapped a different transaction than the one signed here');
	return x_payment;
}

main().catch((err) => die(err?.message ?? String(err)));
