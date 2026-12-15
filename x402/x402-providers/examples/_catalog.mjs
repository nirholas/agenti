// Offline with X402_CATALOG_FILE=<snapshot.json>, otherwise a small live sweep.
import { readFileSync } from 'node:fs';
import { buildSnapshot } from '@nirholas/x402-providers';

export async function loadCatalog() {
	if (process.env.X402_CATALOG_FILE) return JSON.parse(readFileSync(process.env.X402_CATALOG_FILE, 'utf8'));
	return buildSnapshot({ maxItems: 200 });
}
