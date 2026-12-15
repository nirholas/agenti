import { defineConfig } from 'vitest/config'

// Each test signs and checks dozens of real payments, which takes a while on a busy machine.
export default defineConfig({ test: { testTimeout: 120_000 } })
