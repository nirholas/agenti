// A fake club for MCP tests: a fetch implementation that answers the club API
// from fixtures, in either the shape of this repo's server or of three.ws
// (no /api/club/config, extra accepts).

const MAINNET = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const PAY_TO = 'wwwwwDxFWRn7grgr3Esrsg5C6NvDoDHSA4gaCffccrU';

export function paymentRequired(url) {
	return {
		x402Version: 2,
		error: 'payment_required',
		resource: { url, mimeType: 'application/json' },
		accepts: [
			{ scheme: 'exact', network: MAINNET, amount: '10000000', asset: 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump', payTo: PAY_TO, extra: { name: 'THREE', decimals: 6 } },
			{ scheme: 'exact', network: MAINNET, amount: '1000', asset: USDC, payTo: PAY_TO, maxTimeoutSeconds: 60, extra: { name: 'USDC', decimals: 6 } },
		],
	};
}

const TIPS = [
	{ ticket_id: 'a', dancer: '2', dance: 'rumba', label: 'Rumba', payer: 'Payer1', network: MAINNET, amount_atomics: '1000', transaction: 'sig1', created_at: '2026-12-14T10:00:00.000Z', agent: true },
	{ ticket_id: 'b', dancer: '1', dance: 'spin', label: 'Spin', payer: 'Payer2', network: MAINNET, amount_atomics: '1000', transaction: 'sig2', created_at: '2026-12-14T09:00:00.000Z', agent: false },
];

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

/**
 * @param {{ mode?: 'three.ws'|'demo'|'x402', calls?: string[] }} opts
 */
export function fakeClubFetch({ mode = 'three.ws', calls = [] } = {}) {
	return async (url, init = {}) => {
		const u = new URL(url);
		calls.push(`${init.method ?? 'GET'} ${u.pathname}${u.search}`);
		switch (u.pathname) {
			case '/api/club/config':
				if (mode === 'three.ws') return json(404, { ok: false, error: 'not_found' });
				return json(200, {
					name: 'Test Club', payments: mode, network: 'mainnet', caip2: MAINNET, payTo: mode === 'x402' ? PAY_TO : null, asset: USDC, decimals: 6,
					prices: { tip: '1000', cover: '10000' }, feeSponsored: false,
					dancers: [{ id: '1', name: 'Nyx' }, { id: '2', name: 'Ari' }, { id: '3', name: 'Sable' }],
					styles: [{ key: 'rumba', label: 'Rumba', durationSec: 14, track: 'rumba' }, { key: 'twerk', label: 'Pole Twerk', durationSec: 12, track: 'pole', pole: true }],
				});
			case '/api/club/tips':
				return json(200, { tips: TIPS.slice(0, Number(u.searchParams.get('limit') ?? 20)) });
			case '/api/club/leaderboard':
				return json(200, { window: u.searchParams.get('window'), rows: [
					{ dancer: '1', display_name: 'Nyx', total_atomics: '5000', tip_count: 5, agent_tip_count: 4 },
					{ dancer: '2', display_name: 'Ari', total_atomics: '2000', tip_count: 2, agent_tip_count: 0 },
					{ dancer: '4', display_name: 'Vesper', total_atomics: '1000', tip_count: 1, agent_tip_count: 1 },
				] });
			case '/api/x402/dance-tip':
			case '/api/x402/club-cover': {
				if (mode === 'demo') {
					return json(200, u.pathname.endsWith('cover')
						? { ok: true, admitted: true, tier: 'newcomer', demo: true }
						: { ok: true, ticketId: 't1', dancer: u.searchParams.get('dancer'), dance: u.searchParams.get('dance'), label: 'Rumba', durationSec: 14, endsAt: '2026-12-14T10:00:14.000Z', demo: true });
				}
				const pr = paymentRequired(url);
				return json(402, pr, { 'payment-required': Buffer.from(JSON.stringify(pr)).toString('base64') });
			}
			default:
				return json(404, { ok: false, error: 'not_found' });
		}
	};
}
