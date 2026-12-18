import type { CheckResult, CheckStatus } from './types.js'

export type ReportFormat = 'text' | 'markdown' | 'json'

const ORDER: CheckStatus[] = ['fail', 'warn', 'needs-fork', 'skip', 'pass']

export function countByStatus(results: readonly CheckResult[]): Record<CheckStatus, number> {
  const counts = { pass: 0, fail: 0, warn: 0, skip: 0, 'needs-fork': 0 } as Record<CheckStatus, number>
  for (const r of results) counts[r.status]++
  return counts
}

/** True when any check failed: the exit code of the CLI. */
export const hasFailures = (results: readonly CheckResult[]): boolean => results.some((r) => r.status === 'fail')

export function formatReport(title: string, results: readonly CheckResult[], format: ReportFormat = 'text'): string {
  const counts = countByStatus(results)
  const summary = ORDER.filter((s) => counts[s] > 0).map((s) => `${counts[s]} ${s}`).join(', ')
  if (format === 'json') return JSON.stringify({ title, summary: counts, results }, null, 2)
  if (format === 'markdown') {
    const cell = (s: string): string => s.replace(/\|/g, '\\|').replace(/\n/g, ' ')
    return [
      `### ${title}`,
      '',
      '| Check | Result | Detail |',
      '| --- | --- | --- |',
      ...results.map((r) => `| ${r.id}: ${cell(r.title)} | ${r.status}${r.severity ? ` (${r.severity})` : ''} | ${cell(r.detail)} |`),
      '',
      `**${summary}**`,
    ].join('\n')
  }
  const width = Math.max(...results.map((r) => r.id.length), 2)
  return [
    title,
    '',
    ...results.map((r) => `${r.status.toUpperCase().padEnd(10)} ${r.id.padEnd(width)}  ${r.title}${r.severity ? ` [${r.severity}]` : ''}\n${' '.repeat(12 + width)}${r.detail}`),
    '',
    summary,
  ].join('\n')
}
