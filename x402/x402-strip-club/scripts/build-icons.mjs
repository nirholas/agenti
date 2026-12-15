// Render the PNG app icons from public/favicon.svg: iOS ignores SVG
// apple-touch-icons and install prompts want 192/512 PNGs in the manifest.
// `node scripts/build-icons.mjs`; the output is committed (small, deterministic).
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const svg = resolve(root, 'public/favicon.svg');
const out = resolve(root, 'public/icons');
mkdirSync(out, { recursive: true });

const BG = { r: 6, g: 6, b: 6, alpha: 1 };

async function plain(size, name) {
	await sharp(svg, { density: 300 }).resize(size, size, { fit: 'contain', background: BG }).flatten({ background: BG })
		.png({ compressionLevel: 9, palette: true }).toFile(resolve(out, name));
}

// Maskable icons keep the artwork inside the central 80% safe zone.
async function maskable(size, name) {
	const inner = Math.round(size * 0.7);
	const art = await sharp(svg, { density: 300 }).resize(inner, inner, { fit: 'contain', background: { ...BG, alpha: 0 } }).png().toBuffer();
	await sharp({ create: { width: size, height: size, channels: 4, background: BG } })
		.composite([{ input: art, gravity: 'center' }]).flatten({ background: BG })
		.png({ compressionLevel: 9, palette: true }).toFile(resolve(out, name));
}

await plain(180, 'apple-touch-icon.png');
await plain(192, 'icon-192.png');
await plain(512, 'icon-512.png');
await maskable(512, 'icon-maskable-512.png');
console.log('[icons] wrote public/icons/{apple-touch-icon,icon-192,icon-512,icon-maskable-512}.png');
