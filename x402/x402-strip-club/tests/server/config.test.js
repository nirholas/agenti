import { describe, expect, it } from 'vitest';
import { Keypair } from '@solana/web3.js';

import { ConfigError, DEFAULT_CLUB_NAME, loadConfig, parseDancers } from '../../server/config.mjs';
import { encodeBase58 } from '../../server/base58.mjs';
import { NETWORKS } from '../../shared/networks.js';

const PAY_TO = Keypair.fromSeed(new Uint8Array(32).fill(9)).publicKey.toBase58();

function problemsOf(env) {
	try {
		loadConfig(env);
	} catch (err) {
		expect(err).toBeInstanceOf(ConfigError);
		return err.problems;
	}
	return [];
}

describe('loadConfig', () => {
	it('defaults to a demo club with an in-memory store on 8787', () => {
		const c = loadConfig({});
		expect(c.port).toBe(8787);
		expect(c.host).toBe('0.0.0.0');
		expect(c.payments).toBe('demo');
		expect(c.network).toBe('mainnet');
		expect(c.caip2).toBe(NETWORKS.mainnet.caip2);
		expect(c.usdcMint).toBe(NETWORKS.mainnet.usdcMint);
		expect(c.tipAtomics).toBe('1000');
		expect(c.coverAtomics).toBe('10000');
		expect(c.databaseUrl).toBeNull();
		expect(c.feePayer).toBeNull();
		expect(c.name).toBe(DEFAULT_CLUB_NAME);
		expect(c.name).toBe('x402 Strip Club');
		expect(c.dancers).toEqual([{ id: '1', name: 'Nyx' }, { id: '2', name: 'Ari' }, { id: '3', name: 'Sable' }]);
		expect(Object.isFrozen(c)).toBe(true);
	});

	it('requires CLUB_PAY_TO in x402 mode', () => {
		expect(problemsOf({ CLUB_PAYMENTS: 'x402' }).join('\n')).toMatch(/CLUB_PAY_TO is required/);
		expect(loadConfig({ CLUB_PAYMENTS: 'x402', CLUB_PAY_TO: PAY_TO }).payTo).toBe(PAY_TO);
	});

	it('collects every problem at once', () => {
		const problems = problemsOf({
			PORT: 'eighty',
			CLUB_PAYMENTS: 'paypal',
			SOLANA_NETWORK: 'testnet',
			CLUB_PAY_TO: 'not-an-address',
			CLUB_TIP_PRICE: '0.0000001',
			SOLANA_RPC_URL: 'ftp://x',
			LOG_LEVEL: 'loud',
			CLUB_ADMIN_TOKEN: 'short',
			DATABASE_URL: 'mysql://x',
		});
		expect(problems.length).toBeGreaterThanOrEqual(9);
		expect(problems.join('\n')).toMatch(/PORT/);
		expect(problems.join('\n')).toMatch(/CLUB_TIP_PRICE/);
	});

	it('parses prices as USDC decimals and allows a free door but not a free dance', () => {
		const c = loadConfig({ CLUB_TIP_PRICE: '0.25', CLUB_COVER_PRICE: '0' });
		expect(c.tipAtomics).toBe('250000');
		expect(c.coverAtomics).toBe('0');
		expect(problemsOf({ CLUB_TIP_PRICE: '0' }).join()).toMatch(/greater than 0/);
	});

	it('selects devnet and its USDC mint', () => {
		const c = loadConfig({ SOLANA_NETWORK: 'devnet' });
		expect(c.caip2).toBe(NETWORKS.devnet.caip2);
		expect(c.usdcMint).toBe(NETWORKS.devnet.usdcMint);
		expect(c.rpcUrl).toBe(NETWORKS.devnet.defaultRpc);
	});

	it('reads a fee payer from an inline keypair, a base58 secret or a seed', () => {
		const kp = Keypair.generate();
		const inline = loadConfig({ CLUB_FEE_PAYER_KEY: JSON.stringify([...kp.secretKey]) });
		expect(inline.feePayer.publicKey).toBe(kp.publicKey.toBase58());
		const b58 = loadConfig({ CLUB_FEE_PAYER_KEY: encodeBase58(kp.secretKey) });
		expect(b58.feePayer.publicKey).toBe(kp.publicKey.toBase58());
		const seed = loadConfig({ CLUB_FEE_PAYER_KEY: encodeBase58(kp.secretKey.slice(0, 32)) });
		expect(seed.feePayer.publicKey).toBe(kp.publicKey.toBase58());
	});

	it('rejects a corrupt fee payer keypair', () => {
		const kp = Keypair.generate();
		const bad = [...kp.secretKey];
		bad[40] ^= 1;
		expect(problemsOf({ CLUB_FEE_PAYER_KEY: JSON.stringify(bad) }).join()).toMatch(/corrupt/);
		expect(problemsOf({ CLUB_FEE_PAYER_KEY: '/no/such/file.json' }).join()).toMatch(/CLUB_FEE_PAYER_KEY/);
		expect(loadConfig({ CLUB_PAYMENTS_RETENTION_DAYS: '30' }).paymentsRetentionDays).toBe(30);
		expect(loadConfig({}).paymentsRetentionDays).toBeNull();
		expect(problemsOf({ CLUB_PAYMENTS_RETENTION_DAYS: '0' }).join()).toMatch(/at least 1/);
		expect(problemsOf({ CLUB_PAYMENTS_RETENTION_DAYS: '1.5' }).join()).toMatch(/whole number/);
		// a malformed secret is reported without echoing any of it
		const leaked = problemsOf({ CLUB_FEE_PAYER_KEY: '[12,34,56,TOPSECRETKEYMATERIAL]' }).join();
		expect(leaked).toMatch(/not a JSON array/);
		expect(leaked).not.toMatch(/TOPSECRET|56/);
	});

	it('takes dancer names from CLUB_DANCERS', () => {
		expect(loadConfig({ CLUB_DANCERS: 'Luna, Vex ,Kai' }).dancers.map((d) => d.name)).toEqual(['Luna', 'Vex', 'Kai']);
		expect(loadConfig({ CLUB_DANCERS: 'Luna' }).dancers.map((d) => d.name)).toEqual(['Luna', 'Ari', 'Sable']);
		expect(loadConfig({ CLUB_DANCERS: ',Vex,' }).dancers.map((d) => d.name)).toEqual(['Nyx', 'Vex', 'Sable']);
		expect(problemsOf({ CLUB_DANCERS: 'a,b,c,d' }).join()).toMatch(/3 dancer slots/);
		expect(problemsOf({ CLUB_DANCERS: '<script>,b,c' }).join()).toMatch(/CLUB_DANCERS/);
	});

	it('parseDancers keeps slot ids stable', () => {
		expect(parseDancers('').map((d) => d.id)).toEqual(['1', '2', '3']);
	});

	it('trusts the proxy only when asked', () => {
		expect(loadConfig({}).trustProxy).toBe(false);
		expect(loadConfig({ CLUB_TRUST_PROXY: '1' }).trustProxy).toBe(true);
		expect(problemsOf({ CLUB_TRUST_PROXY: 'maybe' }).join()).toMatch(/CLUB_TRUST_PROXY/);
	});

	it('normalizes the public URL', () => {
		expect(loadConfig({ CLUB_PUBLIC_URL: 'https://club.example.com/' }).publicUrl).toBe('https://club.example.com');
	});
});
