// UI language for the club page: a small, dependency-free string table.
//
// English (src/i18n/en.js) is the source of truth; every other locale is a
// copy of its keys, and a key a locale lacks falls back to English. The
// locale comes from ?lang= on the page URL, then navigator.languages, then
// English. src/main.js awaits initI18n() before any scene module renders, so
// t() is already in the visitor's language when the club builds its UI.
//
// Markup carries its keys:
//   data-i18n="key"                       textContent
//   data-i18n-html="key"                  innerHTML; only for strings with
//                                         <b>, <kbd>, <code>, <a> or
//                                         <span data-price> inside (the locale
//                                         tables are repository code, and
//                                         tests/client/i18n.test.js holds every
//                                         locale to English's tags)
//   data-i18n-attr="aria-label:key;title:key2"
//
// Not translated on purpose: dancer and routine names, the club's name,
// x402 / USDC / Solana and wallet names, and messages the server sends.

import en from './en.js';

export const LOCALES = Object.freeze(['en', 'es', 'pt-BR', 'ja', 'ko', 'zh-CN']);

/** Each language in its own words, for the switcher. */
export const LOCALE_NAMES = Object.freeze({
	en: 'English',
	es: 'Español',
	'pt-BR': 'Português (Brasil)',
	ja: '日本語',
	ko: '한국어',
	'zh-CN': '简体中文',
});

// Each table is its own chunk: an English visitor never downloads the others.
// Filled in as the translated tables land; a locale without one stays English.
const LOADERS = {};

let current = 'en';
let table = en;

/**
 * The supported locale for a BCP 47 tag, or null. 'pt', 'pt-PT' → 'pt-BR';
 * 'zh', 'zh-Hans', 'zh-SG' → 'zh-CN'; Traditional Chinese has no table here.
 */
export function matchLocale(tag) {
	const t = String(tag ?? '').trim().replace(/_/g, '-').toLowerCase();
	if (!t) return null;
	const exact = LOCALES.find((l) => l.toLowerCase() === t);
	if (exact) return exact;
	const [lang, ...rest] = t.split('-');
	if (lang === 'zh') {
		if (rest.some((p) => p === 'hant' || p === 'tw' || p === 'hk' || p === 'mo')) return null;
		return 'zh-CN';
	}
	if (lang === 'pt') return 'pt-BR';
	return LOCALES.find((l) => l === lang) || null;
}

/** ?lang= first, then the browser's languages in order, then English. */
export function pickLocale({ search = '', languages = [] } = {}) {
	let fromUrl = null;
	try { fromUrl = new URLSearchParams(search).get('lang'); } catch {}
	const asked = matchLocale(fromUrl);
	if (asked) return asked;
	for (const tag of languages || []) {
		const m = matchLocale(tag);
		if (m) return m;
	}
	return 'en';
}

/** The active locale tag ('en', 'pt-BR', ...). */
export function locale() {
	return current;
}

/** Install a locale's table directly (tests, and initI18n once it loaded). */
export function setLocale(tag, strings = tag === 'en' ? en : null) {
	current = LOCALES.includes(tag) ? tag : 'en';
	table = current === 'en' ? en : (strings || en);
}

function plural(value, n) {
	if (!value || typeof value !== 'object') return value;
	let cat = 'other';
	try { cat = new Intl.PluralRules(current).select(Number(n)); } catch {}
	return value[cat] ?? value.other;
}

/**
 * The string for `key` in the active locale, English when the locale lacks
 * it, the key itself when English lacks it too. `{name}` placeholders take
 * `params.name`; a string that varies by count is { one, other } and picks
 * with params.n.
 */
export function t(key, params) {
	let s = table[key];
	if (s == null) s = en[key];
	if (s == null) return key;
	s = plural(s, params?.n);
	if (!params) return s;
	return String(s).replace(/\{(\w+)\}/g, (m, name) => (params[name] != null ? String(params[name]) : m));
}

let separators = null;
function decimalSeparators() {
	if (separators?.locale === current) return separators;
	let decimal = '.';
	let group = ',';
	try {
		for (const part of new Intl.NumberFormat(current).formatToParts(12345.6)) {
			if (part.type === 'decimal') decimal = part.value;
			if (part.type === 'group') group = part.value;
		}
	} catch {}
	separators = { locale: current, decimal, group };
	return separators;
}

/**
 * A decimal string ('1234.5', from shared/money.js) in the locale's
 * separators. Digits are kept exactly as given: money stays a string and is
 * never rounded through a float.
 */
export function formatDecimal(str) {
	const s = String(str ?? '');
	const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s);
	if (!m) return s;
	const { decimal, group } = decimalSeparators();
	const whole = m[2].replace(/\B(?=(\d{3})+(?!\d))/g, group);
	return m[1] + whole + (m[3] ? decimal + m[3] : '');
}

/** Integer and compact ("1.2K") counts in the active locale. */
export function formatCount(n, { compact = false } = {}) {
	try {
		return new Intl.NumberFormat(current, compact ? { notation: 'compact', maximumFractionDigits: 1 } : {}).format(Number(n) || 0);
	} catch {
		return String(Number(n) || 0);
	}
}

/** Clock time in the active locale. */
export function formatTime(date, { seconds = false } = {}) {
	const d = date instanceof Date ? date : new Date(date);
	if (Number.isNaN(d.getTime())) return '';
	try {
		return d.toLocaleTimeString(current, { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });
	} catch {
		return d.toLocaleTimeString();
	}
}

/** Translate every keyed element under `root`. */
export function applyI18n(root = document) {
	for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
	for (const el of root.querySelectorAll('[data-i18n-html]')) el.innerHTML = t(el.dataset.i18nHtml);
	for (const el of root.querySelectorAll('[data-i18n-attr]')) {
		for (const pair of el.dataset.i18nAttr.split(';')) {
			const [attr, key] = pair.split(':').map((s) => s.trim());
			if (attr && key) el.setAttribute(attr, t(key));
		}
	}
}

/** The language picker in the top bar: a plain <select> that reloads with ?lang=. */
function bindSwitcher(doc) {
	const select = doc.getElementById('club-lang-select');
	if (!select) return;
	select.replaceChildren(...LOCALES.map((tag) => {
		const o = doc.createElement('option');
		o.value = tag;
		o.lang = tag;
		o.textContent = LOCALE_NAMES[tag];
		return o;
	}));
	select.value = current;
	select.addEventListener('change', () => {
		const url = new URL(location.href);
		url.searchParams.set('lang', select.value);
		location.assign(url.href);
	});
}

/**
 * Pick the locale, load its table, set <html lang> and translate the static
 * markup. Never throws: a table that fails to load leaves the page in English.
 */
export async function initI18n({
	search = globalThis.location?.search ?? '',
	languages = globalThis.navigator?.languages ?? [globalThis.navigator?.language].filter(Boolean),
	doc = globalThis.document,
} = {}) {
	const tag = pickLocale({ search, languages });
	let strings = en;
	if (tag !== 'en' && LOADERS[tag]) {
		try {
			strings = (await LOADERS[tag]()).default;
		} catch (err) {
			console.warn(`[i18n] ${tag} failed to load; staying in English`, err);
			setLocale('en');
			if (doc) bindSwitcher(doc);
			return 'en';
		}
	}
	setLocale(LOADERS[tag] || tag === 'en' ? tag : 'en', strings);
	if (doc) {
		doc.documentElement.lang = current;
		applyI18n(doc);
		bindSwitcher(doc);
	}
	return current;
}
