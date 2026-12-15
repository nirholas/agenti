// The Draco/Basis decoders ship once, from public/three/ (copied by
// scripts/copy-three-decoders.mjs). vite.config.js blanks three.js's
// import.meta.url defaults so Vite does not bundle a second, never-fetched copy.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { threeDecoderDefaults, THREE_DECODER_URL } from '../../vite.config.js';
import { DECODER_FILES } from '../../scripts/copy-three-decoders.mjs';

const THREE_JSM = resolve(import.meta.dirname, '../../node_modules/three/examples/jsm');
const loaderPath = (name) => resolve(THREE_JSM, 'loaders', name);
const src = (name) => readFileSync(loaderPath(name), 'utf8');

function transform(name) {
	const warnings = [];
	const out = threeDecoderDefaults().transform.call({ warn: (m) => warnings.push(m) }, src(name), loaderPath(name));
	return { code: out?.code, warnings };
}

describe('three.js decoder defaults', () => {
	it.each(['DRACOLoader.js', 'KTX2Loader.js'])('%s: every default decoder URL is blanked', (name) => {
		expect(src(name).match(THREE_DECODER_URL)?.length).toBeGreaterThan(0);
		const { code, warnings } = transform(name);
		expect(warnings).toEqual([]);
		expect(code).not.toMatch(/\.\.\/libs\/(?:draco|basis)\//);
		expect(code).not.toMatch(/import\.meta\.url/);
	});

	it('leaves other modules alone', () => {
		const plugin = threeDecoderDefaults();
		expect(plugin.transform.call({ warn() {} }, 'new URL("x", import.meta.url)', '/src/main.js')).toBeNull();
	});

	it('copies every file a path-configured loader requests', () => {
		const draco = src('DRACOLoader.js');
		const dracoFiles = [...draco.matchAll(/resolveURL\(\s*'([^']+)'\s*,\s*path\s*\)/g)].map((m) => m[1]);
		expect(dracoFiles.sort()).toEqual([...DECODER_FILES.draco].sort());
		const ktx2 = src('KTX2Loader.js');
		const basisFiles = [...ktx2.matchAll(/loadAsync\(\s*'(basis_[^']+)'\s*\)/g)].map((m) => m[1]);
		expect(basisFiles.sort()).toEqual([...DECODER_FILES.basis].sort());
		for (const [dir, files] of Object.entries(DECODER_FILES)) {
			for (const f of files) expect(() => readFileSync(resolve(THREE_JSM, 'libs', dir, f))).not.toThrow();
		}
	});

	it('the client points the loaders at the copied directories', () => {
		const gltf = readFileSync(resolve(import.meta.dirname, '../../src/loaders/gltf.js'), 'utf8');
		expect(gltf).toContain("localUrl('/three/draco/')");
		expect(gltf).toContain("localUrl('/three/basis/')");
	});
});
