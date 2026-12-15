// Regression: values that arrive from the network (tip rows over SSE, leaderboard
// rows) or from operator config (dancer names and bios) must be HTML-escaped
// before they reach innerHTML in src/club.js. club.js needs WebGL and three.js to
// run, so this guards the templates at the source level.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = readFileSync(new URL('../../src/club.js', import.meta.url), 'utf8');

describe('club.js escapes dynamic HTML', () => {
	it('escapes the tip feed row (payer, dancer, routine, time, amount)', () => {
		const start = src.indexOf('function renderTipRow');
		const body = src.slice(start, src.indexOf('\n}\n', start));
		for (const v of ['who', 'time']) expect(body, v).toContain(`\${escapeText(${v})}`);
		// Dancer and routine go through the translated sentence, escaped as a whole.
		expect(body).toContain("${escapeText(t('feed.tipped', { dancer: dancerName, dance: safeLabel }))}");
		for (const v of ['who', 'dancerName', 'safeLabel', 'time']) {
			expect(body, v).not.toMatch(new RegExp(`\\$\\{${v}\\}`));
		}
	});

	it('escapes leaderboard names', () => {
		expect(src).toContain('<span class="club-lb-name">${escapeText(name)}');
	});

	it('never interpolates a raw dancer name or bio into markup', () => {
		// setAttribute/textContent are safe sinks; only markup templates matter.
		const markup = src.split('\n').filter((l) => !/setAttribute|textContent/.test(l)).join('\n');
		expect(markup).not.toMatch(/\$\{meta\.name\}/);
		expect(markup).not.toMatch(/\$\{meta\.bio\}/);
	});

	it('escapeText covers the five HTML-significant characters', () => {
		const fn = src.slice(src.indexOf('function escapeText'), src.indexOf('\n}\n', src.indexOf('function escapeText')) + 2);
		// eslint-disable-next-line no-new-func
		const escapeText = new Function(`${fn}; return escapeText;`)();
		expect(escapeText(`<img src=x onerror="a('b')">&`)).toBe('&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;');
		expect(escapeText(null)).toBe('');
	});
});
