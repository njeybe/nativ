export type UsageView = 'Day' | 'Model' | 'Role'

export interface UsageCounts {
  inputTokens: number
  outputTokens: number
  // Null when a record has no price; the table shows a dash for it.
  estimateUsd: number | null
  unpricedRecords: number
  records: number
}

export interface UsageBreakdown {
  period: string
  from: string
  to: string
  total: UsageCounts
  days: (UsageCounts & { day: string })[]
  models: (UsageCounts & { model: string | null })[]
  roles: (UsageCounts & { role: string | null })[]
}

export interface UsageReply {
  breakdown: UsageBreakdown
}

export interface UsageRow {
  key: string
  label: string
  inputTokens: number
  outputTokens: number
  tokens: number
  estimateUsd: number | null
  share: number
}

interface Labelled {
  label: string
  counts: UsageCounts
}

// The same plain words the agents list uses for each job.
const jobs: Record<string, string> = {
  architect: 'Architect',
  main: 'Project manager',
  pm: 'Project manager',
  worker: 'Builder',
  verifier: 'Checker',
  documenter: 'Writer',
}

const wholeNumber = new Intl.NumberFormat('en-US')
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

export function roleName(role: string | null) {
  if (!role) return 'Not recorded'
  const key = role.replace(/^nativ:/, '')
  return jobs[key] ?? key
}

export function dayName(day: string) {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

export function currentTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}

export function usageQuery(timeZone: string) {
  return new URLSearchParams({ period: 'this-week', timeZone }).toString()
}

export function tokensOf(counts: UsageCounts) {
  return counts.inputTokens + counts.outputTokens
}

export function tokenText(count: number) {
  return wholeNumber.format(count)
}

export function moneyText(usd: number | null) {
  return usd === null ? '—' : dollars.format(usd)
}

function labelled(breakdown: UsageBreakdown, view: UsageView): Labelled[] {
  if (view === 'Model') {
    return breakdown.models.map((row) => ({
      label: row.model ?? 'Not recorded',
      counts: row,
    }))
  }
  if (view === 'Role') {
    return breakdown.roles.map((row) => ({ label: roleName(row.role), counts: row }))
  }
  return breakdown.days.map((row) => ({ label: dayName(row.day), counts: row }))
}

// Each row's bar is scaled to the largest row in the same view.
export function usageRows(breakdown: UsageBreakdown, view: UsageView): UsageRow[] {
  const parts = labelled(breakdown, view)
  const largest = Math.max(1, ...parts.map((part) => tokensOf(part.counts)))
  return parts.map((part, index) => ({
    key: `${view}-${index}`,
    label: part.label,
    inputTokens: part.counts.inputTokens,
    outputTokens: part.counts.outputTokens,
    tokens: tokensOf(part.counts),
    estimateUsd: part.counts.estimateUsd,
    share: tokensOf(part.counts) / largest,
  }))
}
