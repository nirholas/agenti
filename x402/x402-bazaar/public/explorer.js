// Block-explorer link for an x402 payment receipt. Exact network match (CAIP-2 or
// the v1 alias), and the transaction id must look like a real hash/signature before
// it goes into a URL: it comes back from a third-party endpoint.

const EXPLORERS = {
	'eip155:8453': 'https://basescan.org/tx/',
	base: 'https://basescan.org/tx/',
	'eip155:84532': 'https://sepolia.basescan.org/tx/',
	'base-sepolia': 'https://sepolia.basescan.org/tx/',
	'eip155:1': 'https://etherscan.io/tx/',
	ethereum: 'https://etherscan.io/tx/',
	'eip155:42161': 'https://arbiscan.io/tx/',
	arbitrum: 'https://arbiscan.io/tx/',
	'eip155:10': 'https://optimistic.etherscan.io/tx/',
	optimism: 'https://optimistic.etherscan.io/tx/',
	'eip155:137': 'https://polygonscan.com/tx/',
	polygon: 'https://polygonscan.com/tx/',
	'eip155:43114': 'https://snowtrace.io/tx/',
	avalanche: 'https://snowtrace.io/tx/',
	'eip155:56': 'https://bscscan.com/tx/',
	bsc: 'https://bscscan.com/tx/',
};
const SOLANA_MAINNET = new Set(['solana', 'solana:5eykt4usfv8p8njdtrepy1vzqkqzkvdp']);
const SOLANA_DEVNET = new Set(['solana-devnet', 'solana:etwtrabzayq6imfeykouru166vu2xqa1']);

const EVM_TX = /^0x[0-9a-fA-F]{64}$/;
const SOLANA_SIG = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

/** https URL of the transaction on a block explorer, or null if unknown or malformed. */
export function explorerLink(network, tx) {
	const net = String(network || '').trim().toLowerCase();
	const id = String(tx || '').trim();
	if (!net || !id) return null;
	if (SOLANA_MAINNET.has(net)) return SOLANA_SIG.test(id) ? `https://solscan.io/tx/${id}` : null;
	if (SOLANA_DEVNET.has(net)) return SOLANA_SIG.test(id) ? `https://solscan.io/tx/${id}?cluster=devnet` : null;
	const base = EXPLORERS[net];
	return base && EVM_TX.test(id) ? base + id : null;
}
