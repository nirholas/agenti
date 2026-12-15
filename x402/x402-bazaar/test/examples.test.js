// Every example in examples/ runs offline against the fixture and prints something.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('../examples/', import.meta.url));
const FIXTURE = fileURLToPath(new URL('./fixtures/catalog.json', import.meta.url));

for (const f of readdirSync(DIR).filter((n) => n.endsWith('.mjs') && !n.startsWith('_'))) {
	test(`examples/${f} runs offline`, () => {
		const r = spawnSync(process.execPath, [DIR + f], { encoding: 'utf8', env: { ...process.env, X402_CATALOG_FILE: FIXTURE, CATALOG_TTL_SECONDS: '3600' }, timeout: 30000 });
		assert.equal(r.status, 0, r.stderr);
		assert.ok(r.stdout.trim().length > 0, 'prints output');
		assert.doesNotMatch(r.stdout, /undefined|NaN/);
	});
}
