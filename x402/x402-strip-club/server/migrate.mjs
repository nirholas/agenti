#!/usr/bin/env node
// Schema migrations: server/migrations/*.sql applied in filename order and
// recorded in schema_migrations. The server runs this on boot when
// DATABASE_URL is set; `npm run db:migrate` runs it explicitly (e.g. as a
// release step before rolling instances).
//
// All pending files apply in ONE transaction under a transaction-scoped
// advisory lock, so several instances booting at once serialize here and
// either the whole batch lands or none of it does.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const MIGRATIONS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), 'migrations');

// Any constant works; it only has to be the same for every instance.
const LOCK_KEY = 7_407_201_612;

export function listMigrations(dir = MIGRATIONS_DIR) {
	return readdirSync(dir)
		.filter((f) => f.endsWith('.sql'))
		.sort()
		.map((name) => ({ name, sql: readFileSync(join(dir, name), 'utf8') }));
}

/**
 * @param {import('postgres').Sql} sql a postgres.js client
 * @param {{ dir?: string, logger?: { info: Function } }} [opts]
 * @returns {Promise<string[]>} names applied by this call
 */
export async function runMigrations(sql, { dir = MIGRATIONS_DIR, logger } = {}) {
	const files = listMigrations(dir);
	return sql.begin(async (tx) => {
		await tx`select pg_advisory_xact_lock(${LOCK_KEY})`;
		await tx`
			create table if not exists schema_migrations (
				name       text        primary key,
				applied_at timestamptz not null default now()
			)
		`;
		const done = new Set((await tx`select name from schema_migrations`).map((r) => r.name));
		const applied = [];
		for (const file of files) {
			if (done.has(file.name)) continue;
			// simple protocol: a migration file holds several statements
			await tx.unsafe(file.sql).simple();
			await tx`insert into schema_migrations (name) values (${file.name})`;
			applied.push(file.name);
			logger?.info('migration applied', { migration: file.name });
		}
		return applied;
	});
}

async function main() {
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error('DATABASE_URL is not set; nothing to migrate (the memory store needs no schema).');
		process.exit(1);
	}
	const { default: postgres } = await import('postgres');
	const sql = postgres(url, { max: 1, onnotice: () => {} });
	try {
		const applied = await runMigrations(sql);
		console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Schema is up to date.');
	} catch (err) {
		console.error(`Migration failed: ${err.message}`);
		process.exitCode = 1;
	} finally {
		await sql.end({ timeout: 5 });
	}
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
