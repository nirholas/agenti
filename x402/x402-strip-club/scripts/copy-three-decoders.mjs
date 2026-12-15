// Copy the Draco and Basis (KTX2) decoder binaries that ship with three.js into
// public/three/, where src/loaders/gltf.js loads them from. Runs on
// `npm install` (postinstall). The output is gitignored: it is regenerated from
// the installed three.js version, so the decoders always match the loader.
//
// Only the files DRACOLoader and KTX2Loader fetch for a decoder *path* are
// copied: three.js also ships a glTF-branch Draco build (libs/draco/gltf/),
// which a path-configured DRACOLoader never requests. draco_decoder.js is the
// pure-JS fallback for browsers without WebAssembly (e.g. iOS Lockdown Mode).
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DECODER_FILES = {
	draco: ['draco_wasm_wrapper.js', 'draco_decoder.wasm', 'draco_decoder.js'],
	basis: ['basis_transcoder.js', 'basis_transcoder.wasm'],
};

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const libs = resolve(root, 'node_modules/three/examples/jsm/libs');

if (process.argv[1] === fileURLToPath(import.meta.url) || process.env.npm_lifecycle_event === 'postinstall') {
	if (!existsSync(libs)) {
		console.warn('[decoders] three.js is not installed yet; skipping');
	} else {
		const out = resolve(root, 'public/three');
		// Start clean so copies from older versions of this script (gltf/, READMEs) go away.
		rmSync(out, { recursive: true, force: true });
		for (const [dir, files] of Object.entries(DECODER_FILES)) {
			mkdirSync(resolve(out, dir), { recursive: true });
			for (const file of files) copyFileSync(resolve(libs, dir, file), resolve(out, dir, file));
		}
		console.log('[decoders] copied draco + basis decoders into public/three/');
	}
}
