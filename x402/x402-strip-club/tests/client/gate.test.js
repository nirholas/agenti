// ?demo / ?express skip the cover only where the cover is not a real charge.
import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('document', { getElementById: () => null, querySelector: () => null });
vi.stubGlobal('window', { addEventListener() {}, location: { search: '' } });
vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
const { coverEnforced } = await import('../../src/club-gate.js');

describe('coverEnforced', () => {
	it.each([
		[{ payments: 'x402', prices: { cover: '10000' } }, true],
		[{ payments: 'x402', prices: { cover: '0' } }, false],
		[{ payments: 'demo', prices: { cover: '10000' } }, false],
		[{ payments: 'demo', prices: {} }, false],
	])('%o → %s', (cfg, expected) => expect(coverEnforced(cfg)).toBe(expected));
});
