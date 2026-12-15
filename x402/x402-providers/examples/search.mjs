// Find paid APIs for a capability, cheapest first.
//   node examples/search.mjs "token price"
import { searchItems, sortByPriceAsc } from '@nirholas/x402-providers';
import { loadCatalog } from './_catalog.mjs';

const query = process.argv[2] || 'price';
const snap = await loadCatalog();
const hits = sortByPriceAsc(searchItems(snap.items, query)).slice(0, 5);
for (const it of hits) console.log(`${(it.minPriceLabel || '?').padEnd(10)} ${it.serviceName || it.toolName || it.host}  ${it.resource}`);
if (!hits.length) console.log(`no listings match "${query}"`);
