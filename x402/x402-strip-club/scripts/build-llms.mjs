#!/usr/bin/env node
// Regenerate llms-full.txt (llms.txt followed by every doc, in reading order)
// from the Markdown sources. Run after editing docs: `npm run build:llms`.
// The list of docs lives in server/discovery.mjs (LLMS_FULL_DOCS), which also
// serves the file at /llms-full.txt.

import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildLlmsFull } from '../server/discovery.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = buildLlmsFull();
writeFileSync(resolve(ROOT, 'llms-full.txt'), out);
console.log(`llms-full.txt: ${out.length} bytes`);
