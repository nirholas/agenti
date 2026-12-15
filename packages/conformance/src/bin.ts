#!/usr/bin/env node
/** Prints the scorecard. Exits 1 when agenti fails any scenario. */
import { agentiAdapter, runSuite, scorecard, x402Adapter } from './index.js'

const runs = []
for (const adapter of [agentiAdapter(), x402Adapter({ spendControls: true }), x402Adapter({ spendControls: false })]) {
  runs.push({ name: adapter.name, results: await runSuite(adapter) })
}
console.log(scorecard(runs))

const failed = runs[0]!.results.filter((r) => r.status !== 'pass')
for (const { id, status, attempts } of failed) {
  console.error(`\n${id}: ${status}`)
  for (const a of attempts) console.error(`  expected ${a.expected}, got ${a.actual}: ${a.detail}`)
}
if (failed.length > 0) process.exitCode = 1
