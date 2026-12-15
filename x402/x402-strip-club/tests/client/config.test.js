// src/config.js: config normalisation and the URL mapping that lets the same
// build run at a host root, under a sub-path, and with a remote asset origin.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const DEMO_PAGE = 'https://nirholas.github.io/x402-strip-club/demo/';

async function freshConfig({ page = DEMO_PAGE, base = './' } = {}) {
	vi.resetModules();
	vi.stubEnv('BASE_URL', base);
	vi.stubGlobal('document', { baseURI: page });
	vi.stubGlobal('window', {});
	return import('../../src/config.js');
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

describe('normalizeConfig', () => {
	let cfg;
	beforeEach(async () => { cfg = await freshConfig(); });

	it('fills every field with the documented defaults', () => {
		const c = cfg.normalizeConfig({});
		expect(c.name).toBe('x402 Strip Club');
		expect(c.payments).toBe('demo');
		expect(c.network).toBe('mainnet');
		expect(c.caip2).toBe('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
		expect(c.asset).toBe('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
		expect(c.decimals).toBe(6);
		expect(c.prices).toEqual({ tip: '1000', cover: '10000' });
		expect(c.dancers).toEqual([{ id: '1', name: 'Nyx' }, { id: '2', name: 'Ari' }, { id: '3', name: 'Sable' }]);
		expect(c.assetOrigin).toBe('https://three.ws');
		expect(c.styles.map((s) => s.key)).toContain('hiphop');
		expect(c.static).toBe(false);
	});

	it('keeps valid server values and drops junk', () => {
		const c = cfg.normalizeConfig({
			name: 'Neon Room', payments: 'x402', network: 'devnet', payTo: 'PayTo111',
			prices: { tip: '5000', cover: '0.01' }, feeSponsored: true,
			dancers: [{ id: '2', name: '  Luna ' }, { id: '9', name: 'Nobody' }],
			assetOrigin: 'https://assets.example.com/', rpcProxy: '/api/solana-rpc',
		});
		expect(c.payments).toBe('x402');
		expect(c.network).toBe('devnet');
		expect(c.caip2).toBe('solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1');
		expect(c.prices).toEqual({ tip: '5000', cover: '10000' });
		expect(c.dancers.map((d) => d.name)).toEqual(['Nyx', 'Luna', 'Sable']);
		expect(c.assetOrigin).toBe('https://assets.example.com');
		expect(c.feeSponsored).toBe(true);
	});

	it('never trusts an unknown payments mode', () => {
		expect(cfg.normalizeConfig({ payments: 'free-money' }).payments).toBe('demo');
	});
});

describe('URL mapping', () => {
	it('resolves shipped files and API routes against a GitHub Pages sub-path', async () => {
		const cfg = await freshConfig();
		expect(cfg.baseUrl()).toBe(DEMO_PAGE);
		expect(cfg.localUrl('/club/venue/club-venue.glb')).toBe(DEMO_PAGE + 'club/venue/club-venue.glb');
		expect(cfg.localUrl('/three/draco/')).toBe(DEMO_PAGE + 'three/draco/');
		expect(cfg.apiUrl('/api/club/tips?limit=20')).toBe(DEMO_PAGE + 'api/club/tips?limit=20');
	});

	it('ignores the page file name, query and hash', async () => {
		const cfg = await freshConfig({ page: 'https://example.com/club/index.html?demo#x' });
		expect(cfg.localUrl('/club/audio/pole.mp3')).toBe('https://example.com/club/club/audio/pole.mp3');
	});

	it('works at a host root with an absolute base', async () => {
		const cfg = await freshConfig({ page: 'http://localhost:8787/', base: '/' });
		expect(cfg.apiUrl('/api/health')).toBe('http://localhost:8787/api/health');
	});

	it('sends avatars, clips and the directory to the asset origin', async () => {
		const cfg = await freshConfig();
		expect(cfg.assetUrl('/avatars/default.glb')).toBe('https://three.ws/avatars/default.glb');
		cfg.setConfig({ assetOrigin: 'https://cdn.example.org' });
		expect(cfg.assetUrl('/animations/clips/idle.json')).toBe('https://cdn.example.org/animations/clips/idle.json');
		expect(cfg.assetUrl('https://other.example/x.glb')).toBe('https://other.example/x.glb');
		expect(cfg.mapManifest([{ name: 'idle', url: '/animations/clips/idle.json' }, null]))
			.toEqual([{ name: 'idle', url: 'https://cdn.example.org/animations/clips/idle.json' }, null]);
	});

	it('passes absolute URLs through untouched', async () => {
		const cfg = await freshConfig();
		expect(cfg.localUrl('https://x.example/a.glb')).toBe('https://x.example/a.glb');
		expect(cfg.localUrl('data:,hi')).toBe('data:,hi');
	});
});

describe('loadClubConfig', () => {
	it('fetches <base>/api/club/config and publishes window.CLUB_CONFIG', async () => {
		const cfg = await freshConfig();
		const seen = [];
		const fetchImpl = async (url) => {
			seen.push(url);
			return new Response(JSON.stringify({ name: 'Club Test', payments: 'x402', prices: { tip: '2500', cover: '0' } }), { status: 200 });
		};
		const c = await cfg.loadClubConfig({ fetchImpl });
		expect(seen).toEqual([DEMO_PAGE + 'api/club/config']);
		expect(c.name).toBe('Club Test');
		expect(globalThis.window.CLUB_CONFIG).toBe(c);
		expect(Object.isFrozen(c)).toBe(true);
		expect(cfg.priceLabel('tip')).toBe('$0.0025');
		expect(cfg.coverIsFree()).toBe(true);
		expect(cfg.dancerName('3')).toBe('Sable');
	});

	it('falls back to defaults when the API is down', async () => {
		const cfg = await freshConfig();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const c = await cfg.loadClubConfig({ fetchImpl: async () => new Response('nope', { status: 503 }) });
		expect(c.unavailable).toBe(true);
		expect(c.payments).toBe('demo');
		expect(cfg.priceLabel('tip')).toBe('$0.001');
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});
});
