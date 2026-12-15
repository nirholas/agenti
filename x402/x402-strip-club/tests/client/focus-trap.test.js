// The picker modals keep Tab inside and hand focus back on close.
import { describe, expect, it } from 'vitest';
import { trapFocus } from '../../src/shared/focus-trap.js';

function fakeDom() {
	const listeners = [];
	const doc = {
		activeElement: null,
		addEventListener: (t, fn) => listeners.push(fn),
		removeEventListener: (t, fn) => listeners.splice(listeners.indexOf(fn), 1),
		key(key, shiftKey = false) {
			const e = { key, shiftKey, prevented: false, preventDefault() { this.prevented = true; } };
			for (const fn of [...listeners]) fn(e);
			return e;
		},
		listeners,
	};
	const el = (name) => ({
		name, hidden: false, offsetParent: {}, isConnected: true,
		getAttribute: () => null,
		focus() { doc.activeElement = this; },
	});
	const opener = el('opener');
	const items = [el('close'), el('search'), el('pick')];
	const container = {
		querySelectorAll: () => items,
		contains: (n) => items.includes(n),
		focus() { doc.activeElement = this; },
	};
	return { doc, opener, items, container };
}

describe('trapFocus', () => {
	it('focuses the initial element, wraps Tab both ways and restores focus', () => {
		const { doc, opener, items, container } = fakeDom();
		opener.focus();
		const release = trapFocus(container, { initial: items[1], doc });
		expect(doc.activeElement).toBe(items[1]);

		items[2].focus();
		expect(doc.key('Tab').prevented).toBe(true);
		expect(doc.activeElement).toBe(items[0]);

		expect(doc.key('Tab', true).prevented).toBe(true);
		expect(doc.activeElement).toBe(items[2]);

		items[1].focus();
		expect(doc.key('Tab').prevented).toBe(false); // the browser moves focus normally

		release();
		expect(doc.listeners).toHaveLength(0);
		expect(doc.activeElement).toBe(opener);
		release(); // idempotent
	});
});
