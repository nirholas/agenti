// Regressions for client hardening: third-party profile links, configured tip
// price in the stage HUD, and iOS input zoom in the tip flow.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { safeHref } from '../../src/agent-picker.js';

describe('safeHref', () => {
	it.each([
		['https://three.ws/agents/1', 'https://three.ws/agents/1'],
		['http://example.com/x', 'http://example.com/x'],
		['javascript:alert(1)', null],
		['JaVaScRiPt:alert(1)', null],
		['data:text/html,<script>1</script>', null],
		['vbscript:x', null],
	])('%s → %s', (input, out) => expect(safeHref(input)).toBe(out));
});

describe('tip HUD price', () => {
	it('reads the configured tip price instead of a hard-coded $0.001', () => {
		const src = readFileSync(new URL('../../src/club-tip-hud.js', import.meta.url), 'utf8');
		expect(src).not.toMatch(/Tip \$0\.001/);
		expect(src).toContain("priceLabel('tip')");
	});
});

describe('iOS zoom guard', () => {
	it('keeps the tip-flow selects at 16px on phones', () => {
		const css = readFileSync(new URL('../../src/mobile.css', import.meta.url), 'utf8');
		expect(css).toMatch(/select\.club-pole-select,\s*select\.club-agent-select\s*\{\s*font-size: 16px;/);
	});
});
