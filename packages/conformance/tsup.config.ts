import { defineConfig } from 'tsup'

export default defineConfig({
  entry: { index: 'src/index.ts', bin: 'src/bin.ts', 'x402/index': 'src/x402/index.ts' },
  format: ['esm'],
  dts: true,
})
