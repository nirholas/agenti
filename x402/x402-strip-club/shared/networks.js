// Solana networks the club can settle on. CAIP-2 ids are what x402 v2 puts in
// `network`; the USDC mints are Circle's canonical ones. Isomorphic.

export const NETWORKS = Object.freeze({
	mainnet: Object.freeze({
		name: 'mainnet',
		caip2: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
		usdcMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
		defaultRpc: 'https://api.mainnet-beta.solana.com',
		explorerTx: (sig) => `https://solscan.io/tx/${encodeURIComponent(sig)}`,
		explorerAddress: (addr) => `https://solscan.io/account/${encodeURIComponent(addr)}`,
	}),
	devnet: Object.freeze({
		name: 'devnet',
		caip2: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
		usdcMint: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',
		defaultRpc: 'https://api.devnet.solana.com',
		explorerTx: (sig) => `https://solscan.io/tx/${encodeURIComponent(sig)}?cluster=devnet`,
		explorerAddress: (addr) => `https://solscan.io/account/${encodeURIComponent(addr)}?cluster=devnet`,
	}),
});

export const USDC_DECIMALS = 6;

/** @param {string} name 'mainnet' | 'devnet' (also accepts 'mainnet-beta' and CAIP-2 ids) */
export function networkByName(name) {
	const n = String(name ?? '').trim();
	if (n === 'mainnet' || n === 'mainnet-beta' || n === NETWORKS.mainnet.caip2) return NETWORKS.mainnet;
	if (n === 'devnet' || n === NETWORKS.devnet.caip2) return NETWORKS.devnet;
	return null;
}
