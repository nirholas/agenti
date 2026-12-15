// Valid arguments for every tool in the library, derived from the fixture catalog.
import { capabilityKeyer, findArbitrage, listProviders } from '../src/core/analysis.js';

export function sampleArgs(name, fixture) {
	const items = fixture.items;
	const arbKey = findArbitrage(items).opportunities[0]?.key;
	const keyOf = capabilityKeyer(items);
	const target = items.find((it) => keyOf(it) === arbKey) || items[0];
	const ref = { resource_url: target.resource, ...(target.toolName ? { tool_name: target.toolName } : {}) };
	const hosts = listProviders(items).slice(0, 2).map((p) => p.host);
	return (
		{
			search_services: { query: 'price', limit: 5 },
			list_services: { limit: 5 },
			get_service: ref,
			service_context: ref,
			price_check: ref,
			catalog_status: {},
			list_providers: { limit: 5 },
			get_provider: { host: hosts[0], limit: 5 },
			compare_providers: { hosts },
			find_arbitrage: { limit: 5 },
			cheapest_for: { query: 'price', limit: 5 },
		}[name] ?? {}
	);
}
