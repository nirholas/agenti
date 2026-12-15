/**
 * Collects evidence an auditor may ask for and lists it next to the Trust
 * Services Criteria it can support. This does not make anyone SOC 2
 * compliant: a report comes from an independent CPA firm that examines your
 * whole organisation, not from a library.
 */
import type { ApprovalQueue } from './approvals.js'
import type { Anchor, AuditLog } from './audit.js'
import type { BudgetEngine } from './budget.js'
import { canonicalize, sha256Hex } from './canonical.js'
import type { SanctionsScreener } from './sanctions.js'

export interface EvidenceItem {
  id: string
  title: string
  /** Trust Services Criteria this can support, for example "CC6.1". */
  criteria: string[]
  /** What the item does not show, so nobody relies on it for more. */
  limits: string
  records: unknown
  sha256: string
}

export interface EvidenceBundle {
  notice: string
  generatedAt: string
  period: { from: string; to: string }
  items: EvidenceItem[]
  /** Criteria in scope of these helpers for which no evidence was supplied. */
  gaps: string[]
  sha256: string
}

export interface EvidenceSources {
  budget?: BudgetEngine
  approvals?: ApprovalQueue
  audit?: AuditLog
  anchors?: Anchor[]
  sanctions?: SanctionsScreener
}

export const SOC2_NOTICE =
  'Evidence export only. It does not state or imply SOC 2 compliance. Your auditor decides which evidence is enough.'

const CRITERIA: Record<string, string> = {
  'CC5.2': 'Control activities over technology',
  'CC6.1': 'Logical access security',
  'CC6.3': 'Access based on roles and least privilege',
  'CC7.2': 'Monitoring for anomalies',
  'CC7.3': 'Evaluation of security events',
  'CC8.1': 'Change management',
  'PI1.2': 'Complete and accurate inputs',
  'PI1.4': 'Complete and accurate outputs',
}

/** Export evidence for a period. `to` is exclusive. The audit log is verified first, and a broken log throws. */
export function exportSoc2Evidence(sources: EvidenceSources, period: { from: Date; to: Date }, now: Date = new Date()): EvidenceBundle {
  const [from, to] = [period.from.getTime(), period.to.getTime()]
  if (!(from < to)) throw new Error('The period must start before it ends')
  const within = (at: number): boolean => at >= from && at < to
  const items: EvidenceItem[] = []
  const add = (id: string, title: string, criteria: string[], limits: string, records: unknown): void => {
    items.push({ id, title, criteria, limits, records: JSON.parse(canonicalize(records)) as unknown, sha256: sha256Hex(canonicalize(records)) })
  }

  if (sources.budget) {
    add('spending-policies', 'Spending limits per agent, with delegation', ['CC5.2', 'CC6.1', 'CC6.3'], 'Shows the limits at export time, not how they changed during the period.', sources.budget.describe())
    add('spending-ledger', 'Payments reserved or made under those limits', ['PI1.2', 'PI1.4'], 'Covers only payments made through the budget engine.', sources.budget.entries().filter((e) => within(e.at)))
  }
  if (sources.approvals) {
    add('human-approvals', 'Approval decisions and who made them', ['CC5.2', 'CC6.1', 'CC6.3'], 'Identifies people by the token name you gave them.', sources.approvals.list().filter((a) => within(a.createdAt)))
  }
  if (sources.audit) {
    sources.audit.verify()
    const entries = sources.audit.list().filter((e) => within(Date.parse(e.at)))
    const denied = entries.filter((e) => e.type.endsWith('.denied'))
    add('audit-log', 'Hash-chained audit log entries', ['CC7.2', 'PI1.4'], 'Proves order and integrity after writing. It cannot show events that were never logged.', { logSize: sources.audit.size, entries })
    add('denied-actions', 'Actions that were refused (entry types ending in ".denied")', ['CC7.2', 'CC7.3'], 'Shows refusals, not how your team followed up.', denied)
    const changes = entries.filter((e) => e.type.startsWith('policy.'))
    if (changes.length) add('policy-changes', 'Logged policy changes (entry types starting with "policy.")', ['CC8.1'], 'Covers policy changes only, not your code or infrastructure.', changes)
  }
  if (sources.anchors?.length) add('audit-anchors', 'Audit log roots published on chain', ['PI1.4', 'CC7.2'], 'Check each one against the chain with verifyAnchor.', sources.anchors)
  if (sources.sanctions) add('sanctions-list', 'State of the sanctions list', ['CC5.2'], 'Shows the list at export time.', sources.sanctions.status())

  const covered = new Set(items.flatMap((i) => i.criteria))
  const body = {
    notice: SOC2_NOTICE,
    generatedAt: now.toISOString(),
    period: { from: period.from.toISOString(), to: period.to.toISOString() },
    items,
    gaps: Object.entries(CRITERIA).filter(([id]) => !covered.has(id)).map(([id, title]) => `${id} ${title}`),
  }
  return { ...body, sha256: sha256Hex(canonicalize(body)) }
}
