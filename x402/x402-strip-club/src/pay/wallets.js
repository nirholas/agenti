// Solana wallet discovery for the checkout.
//
// Wallet Standard first (Phantom, Solflare, Backpack and most current wallets
// register there), then the legacy injected providers for older extensions.
// Every wallet is wrapped in the same small adapter:
//
//   { id, name, icon, connect() → base58 address,
//     signTransaction(bytes, chain) → signed serialized bytes }

import { getWallets } from '@wallet-standard/app';
import { t } from '../i18n/index.js';

const SIGN_TX = 'solana:signTransaction';
const CONNECT = 'standard:connect';

/** Install pages for the no-wallet state. */
export const WALLET_INSTALL_LINKS = [
	{ name: 'Phantom', url: 'https://phantom.com/download' },
	{ name: 'Solflare', url: 'https://solflare.com/download' },
	{ name: 'Backpack', url: 'https://backpack.app/download' },
];

function standardAdapter(wallet) {
	let account = null;
	return {
		id: `std:${wallet.name}`,
		name: wallet.name,
		icon: typeof wallet.icon === 'string' ? wallet.icon : '',
		kind: 'standard',
		async connect() {
			const existing = wallet.accounts?.find((a) => a.features?.includes?.(SIGN_TX)) || wallet.accounts?.[0];
			if (existing) {
				account = existing;
			} else {
				const out = await wallet.features[CONNECT].connect();
				const accounts = out?.accounts?.length ? out.accounts : wallet.accounts;
				account = accounts?.find((a) => a.features?.includes?.(SIGN_TX)) || accounts?.[0] || null;
			}
			if (!account?.address) throw Object.assign(new Error(`${wallet.name} did not share an account`), { code: 'rejected' });
			return account.address;
		},
		async signTransaction(bytes, chain) {
			const feature = wallet.features[SIGN_TX];
			const input = { account, transaction: bytes };
			if (chain && Array.isArray(account?.chains) && account.chains.length) {
				// Signing without the chain lets the wallet assume its default
				// cluster; a devnet club would get a mainnet signature that fails.
				if (!account.chains.includes(chain)) {
					const where = chain === 'solana:devnet' ? 'Solana devnet' : 'Solana mainnet';
					throw Object.assign(new Error(t('pay.wrong_chain', { wallet: wallet.name, network: where })), { code: 'wrong_network', custom: true });
				}
				input.chain = chain;
			}
			const [out] = await feature.signTransaction(input);
			if (!out?.signedTransaction) throw new Error(`${wallet.name} returned no signed transaction`);
			return new Uint8Array(out.signedTransaction);
		},
	};
}

let web3Promise = null;
function loadWeb3() {
	// Only the legacy injected path needs a VersionedTransaction object; keep
	// @solana/web3.js out of the main bundle.
	web3Promise ??= import('@solana/web3.js');
	return web3Promise;
}

function injectedAdapter(id, name, provider) {
	return {
		id: `inj:${id}`,
		name,
		icon: '',
		kind: 'injected',
		async connect() {
			const res = await provider.connect();
			const pk = res?.publicKey || provider.publicKey;
			const address = pk?.toBase58?.() || pk?.toString?.();
			if (!address) throw Object.assign(new Error(`${name} did not share an account`), { code: 'rejected' });
			return address;
		},
		async signTransaction(bytes) {
			const { VersionedTransaction } = await loadWeb3();
			const tx = VersionedTransaction.deserialize(bytes);
			const signed = await provider.signTransaction(tx);
			return new Uint8Array(signed.serialize());
		},
	};
}

/**
 * Every Solana wallet that can sign a transaction in this browser, deduped by
 * name (a wallet registered both ways appears once, via Wallet Standard).
 * @param {Window & typeof globalThis} [win]
 */
export function detectWallets(win = typeof window !== 'undefined' ? window : undefined) {
	const out = [];
	const seen = new Set();
	const add = (adapter) => {
		const key = adapter.name.toLowerCase();
		if (seen.has(key)) return;
		seen.add(key);
		out.push(adapter);
	};
	try {
		for (const w of getWallets().get()) {
			if (!w?.features?.[SIGN_TX] || !w.features[CONNECT]) continue;
			if (!w.chains?.some?.((c) => String(c).startsWith('solana:'))) continue;
			add(standardAdapter(w));
		}
	} catch {
		// Wallet Standard unavailable: the injected providers below still work.
	}
	if (!win) return out;
	const injected = [
		['phantom', 'Phantom', win.phantom?.solana || (win.solana?.isPhantom ? win.solana : null)],
		['solflare', 'Solflare', win.solflare?.isSolflare || win.solflare ? win.solflare : (win.solana?.isSolflare ? win.solana : null)],
		['backpack', 'Backpack', win.backpack?.isBackpack ? win.backpack : (win.xnft?.solana || null)],
	];
	for (const [id, name, provider] of injected) {
		if (provider && typeof provider.connect === 'function' && typeof provider.signTransaction === 'function') {
			add(injectedAdapter(id, name, provider));
		}
	}
	return out;
}

/** Re-run `cb` when a wallet registers late (extensions inject after load). */
export function onWalletsChanged(cb) {
	try {
		return getWallets().on('register', cb);
	} catch {
		return () => {};
	}
}
