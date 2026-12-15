// The widest price spreads for the same capability across providers.
//   node examples/arbitrage.mjs
import { findArbitrage } from '@nirholas/x402-providers/analysis';
import { loadCatalog } from './_catalog.mjs';

const snap = await loadCatalog();
const { opportunities } = findArbitrage(snap.items, { limit: 5 });
for (const o of opportunities) console.log(`${o.capability}: ${o.minPriceLabel} to ${o.maxPriceLabel} (${o.verdict})`);
if (!opportunities.length) console.log('no spreads in this catalog');
