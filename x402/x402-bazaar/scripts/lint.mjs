#!/usr/bin/env node
// Dependency-free lint: every JS file must parse (node --check), every JSON file must
// parse, relative Markdown links must resolve, and no source file may contain a
// leftover debugger statement or merge marker.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const SKIP = new Set(['node_modules', '.git', '.wrangler']);
const files = [];
(function walk(dir) {
	for (const name of readdirSync(dir)) {
		if (SKIP.has(name)) continue;
		const p = join(dir, name);
		const st = statSync(p, { throwIfNoEntry: false });
		if (!st) continue; // dangling symlink
		if (st.isDirectory()) walk(p);
		else files.push(p);
	}
})(ROOT);

let bad = 0;
const fail = (f, msg) => {
	bad++;
	console.error(`${relative(ROOT, f)}: ${msg}`);
};
for (const f of files) {
	if (/\.(m?js)$/.test(f)) {
		try {
			execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
		} catch (e) {
			fail(f, String(e.stderr || e.message).trim().split('\n').slice(0, 4).join(' '));
		}
		const src = readFileSync(f, 'utf8');
		if (/^\s*debugger;?\s*$/m.test(src)) fail(f, 'debugger statement');
		if (/^(<{7}|>{7}|={7})( |$)/m.test(src)) fail(f, 'merge conflict marker');
	} else if (/\.md$/.test(f)) {
		// Relative links in Markdown must point at a file or folder that exists.
		const src = readFileSync(f, 'utf8').replace(/```[\s\S]*?```/g, '');
		for (const [, target] of src.matchAll(/\]\(([^)\s]+)\)/g)) {
			if (/^(https?:|mailto:|#)/.test(target)) continue;
			const path = decodeURIComponent(target.split('#')[0]);
			if (path && !statSync(join(f, '..', path), { throwIfNoEntry: false })) fail(f, `broken link ${target}`);
		}
	} else if (/\.json$/.test(f) && !f.includes('/fixtures/')) {
		try {
			JSON.parse(readFileSync(f, 'utf8'));
		} catch (e) {
			fail(f, `invalid JSON: ${e.message}`);
		}
	}
}
console.log(bad ? `${bad} problem(s)` : `lint ok (${files.length} files)`);
process.exit(bad ? 1 : 0);
