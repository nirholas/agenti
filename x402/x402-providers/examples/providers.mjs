// The providers with the most paid endpoints, and one provider's profile.
//   node examples/providers.mjs
import { listProviders, providerProfile } from '@nirholas/x402-providers/analysis';
import { loadCatalog } from './_catalog.mjs';

const snap = await loadCatalog();
const top = listProviders(snap.items).slice(0, 5);
for (const p of top) console.log(`${String(p.serviceCount).padStart(4)}  ${p.host}  median ${p.medianPriceLabel || '?'}`);
if (top[0]) {
	const prof = providerProfile(snap.items, top[0].host, { limit: 3 });
	console.log(`\n${prof.host}: ${prof.serviceCount} services on ${prof.networks.join(', ')}`);
}
