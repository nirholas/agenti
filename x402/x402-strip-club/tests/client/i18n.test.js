// src/i18n/: every locale mirrors English (keys, placeholders, markup), the
// locale is picked from ?lang= then the browser, missing strings fall back to
// English, and the markup in index.html and the t() calls in src/ only use
// keys English defines.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import en from '../../src/i18n/en.js';
import {
	LOCALES, LOCALE_NAMES, applyI18n, formatDecimal, initI18n, locale, matchLocale, pickLocale, setLocale, t,
} from '../../src/i18n/index.js';

const ROOT = resolve(import.meta.dirname, '../..');
const INDEX = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
const TRANSLATED = LOCALES.filter((l) => l !== 'en');
const TABLES = Object.fromEntries(await Promise.all(
	TRANSLATED.filter((l) => existsSync(resolve(ROOT, `src/i18n/${l}.js`)))
		.map(async (l) => [l, (await import(`../../src/i18n/${l}.js`)).default]),
));

const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const tags = (s) => [...String(s).matchAll(/<\/?[a-z][^>]*>/gi)].map((m) => m[0]).sort();
const KEEP = ['Nyx', 'Ari', 'Sable', 'x402', 'USDC', 'Solana', '$THREE'];

afterEach(() => {
	setLocale('en');
	vi.unstubAllGlobals();
});

describe('locale tables', () => {
	it('are the languages of the translated READMEs', () => {
		expect(LOCALES).toEqual(['en', 'es', 'pt-BR', 'ja', 'ko', 'zh-CN']);
		for (const l of LOCALES) {
			expect(LOCALE_NAMES[l]).toBeTruthy();
			if (l !== 'en') expect(statSync(resolve(ROOT, `README.${l}.md`)).isFile()).toBe(true);
		}
	});

	it('each translated table has exactly the English keys', () => {
		for (const [l, table] of Object.entries(TABLES)) {
			expect(Object.keys(table).sort(), l).toEqual(Object.keys(en).sort());
		}
	});

	it('each translated table keeps placeholders, markup and names', () => {
		for (const [l, table] of Object.entries(TABLES)) {
			for (const [key, source] of Object.entries(en)) {
				const value = table[key];
				const where = `${l} ${key}`;
				if (typeof source === 'object') {
					expect(value, where).toHaveProperty('other');
					for (const form of Object.values(value)) expect(placeholders(form), where).toEqual(placeholders(source.other));
					continue;
				}
				expect(typeof value, where).toBe('string');
				expect(value.trim(), where).not.toBe('');
				expect(placeholders(value), where).toEqual(placeholders(source));
				expect(tags(value), where).toEqual(tags(source));
				for (const word of KEEP) {
					if (source.includes(word)) expect(value, `${where} keeps ${word}`).toContain(word);
				}
			}
		}
	});

	it('marks every string with markup as _html, and only those', () => {
		for (const [key, value] of Object.entries(en)) {
			if (typeof value !== 'string') continue;
			expect(tags(value).length > 0, key).toBe(key.endsWith('_html'));
		}
	});
});

describe('pickLocale', () => {
	it('takes ?lang= first, case-insensitively', () => {
		expect(pickLocale({ search: '?lang=ja', languages: ['es'] })).toBe('ja');
		expect(pickLocale({ search: '?lite&lang=PT-br' })).toBe('pt-BR');
		expect(pickLocale({ search: '?lang=zh-cn' })).toBe('zh-CN');
	});

	it('then the browser languages in order, then English', () => {
		expect(pickLocale({ search: '?lang=xx', languages: ['de-DE', 'ko-KR', 'es'] })).toBe('ko');
		expect(pickLocale({ languages: ['fr', 'de'] })).toBe('en');
		expect(pickLocale({})).toBe('en');
	});

	it('maps regional variants onto the tables we have', () => {
		expect(matchLocale('es-MX')).toBe('es');
		expect(matchLocale('pt-PT')).toBe('pt-BR');
		expect(matchLocale('pt')).toBe('pt-BR');
		expect(matchLocale('zh')).toBe('zh-CN');
		expect(matchLocale('zh-Hans-SG')).toBe('zh-CN');
		expect(matchLocale('zh-TW')).toBeNull();
		expect(matchLocale('zh-Hant')).toBeNull();
		expect(matchLocale('ja_JP')).toBe('ja');
		expect(matchLocale('')).toBeNull();
	});
});

describe('t', () => {
	it('fills placeholders and picks plural forms', () => {
		expect(t('pole.tip', { price: '$0.001' })).toBe('Tip $0.001');
		expect(t('lb.tips', { n: 1 })).toBe('1 tip');
		expect(t('lb.tips', { n: 3 })).toBe('3 tips');
		expect(t('pole.stats', { people: 2 })).toBe('2 from people · {agents} from agents');
	});

	it('falls back to English for a missing key, and to the key for an unknown one', () => {
		setLocale('es', { 'pole.style': 'Estilo' });
		expect(locale()).toBe('es');
		expect(t('pole.style')).toBe('Estilo');
		expect(t('pole.idle')).toBe('Idle');
		expect(t('no.such.key')).toBe('no.such.key');
	});
});

describe('numbers and prices', () => {
	it('localises separators without touching the digits', () => {
		expect(formatDecimal('1234.5')).toBe('1,234.5');
		expect(formatDecimal('0.000001')).toBe('0.000001');
		setLocale('es', {});
		expect(formatDecimal('0.001')).toBe('0,001');
		setLocale('pt-BR', {});
		expect(formatDecimal('1234.123456')).toBe('1.234,123456');
		expect(formatDecimal('not a number')).toBe('not a number');
	});

	it('priceLabel follows the locale', async () => {
		vi.stubGlobal('document', { baseURI: 'https://club.example/' });
		vi.stubGlobal('window', {});
		const { priceLabel, setConfig } = await import('../../src/config.js');
		setConfig({});
		expect(priceLabel('tip')).toBe('$0.001');
		setLocale('pt-BR', {});
		expect(priceLabel('tip')).toBe('$0,001');
		setLocale('zh-CN', {});
		expect(priceLabel('cover')).toBe('$0.01');
	});
});

/** A stand-in for the few DOM calls applyI18n and initI18n make. */
function fakeDoc(nodes) {
	const all = nodes.map(({ i18n, html, attr }) => ({
		dataset: { ...(i18n ? { i18n } : {}), ...(html ? { i18nHtml: html } : {}), ...(attr ? { i18nAttr: attr } : {}) },
		textContent: '',
		innerHTML: '',
		attrs: {},
		setAttribute(k, v) { this.attrs[k] = v; },
	}));
	return {
		nodes: all,
		documentElement: { lang: 'en' },
		getElementById: () => null,
		querySelectorAll(sel) {
			const key = { '[data-i18n]': 'i18n', '[data-i18n-html]': 'i18nHtml', '[data-i18n-attr]': 'i18nAttr' }[sel];
			return all.filter((n) => n.dataset[key] != null);
		},
	};
}

describe('applyI18n and initI18n', () => {
	it('translate text, markup and attributes and set <html lang>', async () => {
		const doc = fakeDoc([
			{ i18n: 'pole.style' },
			{ html: 'top.per_dance_html' },
			{ attr: 'aria-label:react.fire_aria;title:react.fire' },
		]);
		const table = TABLES.es || en;
		const want = TABLES.es ? 'es' : 'en';
		expect(await initI18n({ search: '?lang=es', languages: [], doc })).toBe(want);
		expect(doc.documentElement.lang).toBe(want);
		const [text, html, attr] = doc.nodes;
		expect(text.textContent).toBe(table['pole.style']);
		expect(html.innerHTML).toBe(table['top.per_dance_html']);
		expect(attr.attrs).toEqual({ 'aria-label': table['react.fire_aria'], title: table['react.fire'] });
		applyI18n(doc);
		expect(text.textContent).toBe(table['pole.style']);
	});

	it('stays English for an English browser', async () => {
		const doc = fakeDoc([{ i18n: 'pole.style' }]);
		expect(await initI18n({ search: '', languages: ['en-GB'], doc })).toBe('en');
		expect(doc.documentElement.lang).toBe('en');
		expect(doc.nodes[0].textContent).toBe('Style');
	});
});

describe('keys in use', () => {
	it('index.html: every key exists and its English matches the markup', () => {
		for (const [, key, text] of INDEX.matchAll(/data-i18n="([^"]+)"[^>]*>([^<]*)</g)) {
			expect(en[key], key).toBeTypeOf('string');
			expect(text.trim(), key).toBe(en[key]);
		}
		for (const [, key] of INDEX.matchAll(/data-i18n-html="([^"]+)"/g)) {
			expect(key.endsWith('_html') && typeof en[key] === 'string', key).toBe(true);
		}
		for (const [tag, spec] of INDEX.matchAll(/<[^>]*data-i18n-attr="([^"]+)"[^>]*>/g)) {
			for (const pair of spec.split(';')) {
				const [attr, key] = pair.split(':');
				expect(en[key], key).toBeTypeOf('string');
				const current = new RegExp(`\\s${attr}="([^"]*)"`).exec(tag)?.[1];
				expect(current, `${attr} of ${key}`).toBe(en[key]);
			}
		}
	});

	it("src/: every literal t('key') exists in English", () => {
		const files = [];
		const walk = (dir) => {
			for (const name of readdirSync(dir)) {
				const p = join(dir, name);
				if (statSync(p).isDirectory()) walk(p);
				else if (name.endsWith('.js')) files.push(p);
			}
		};
		walk(resolve(ROOT, 'src'));
		const used = new Set();
		for (const f of files) {
			for (const [, key] of readFileSync(f, 'utf8').matchAll(/\bt\(\s*'([a-z0-9_.]+)'/g)) used.add(key);
		}
		expect(used.size).toBeGreaterThan(150);
		for (const key of used) expect(en[key], key).toBeDefined();
	});
});
