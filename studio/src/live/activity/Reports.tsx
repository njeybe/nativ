import { useEffect, useState } from 'react'
import { Copy } from 'lucide-react'
import { z } from 'zod'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ChoiceGroup } from '../../components/ui/ChoiceGroup'
import { EmptyState } from '../../components/ui/EmptyState'
import { Notice } from '../../components/ui/Notice'
import { Skeleton } from '../../components/ui/Skeleton'
import { api, ApiError } from '../client'
import type { View } from '../view'
import { UNWRITTEN_TEXT } from './Updates'

const reportSchema = z.object({
  title: z.string(),
  from: z.string().nullable(),
  to: z.string().nullable(),
  results: z.array(z.object({ taskId: z.string(), text: z.string(), completedAt: z.string() })),
  quality: z.object({
    finished: z.number(),
    checked: z.number(),
    passed: z.number(),
    failed: z.number(),
    unchecked: z.number(),
  }),
  cost: z.object({
    usd: z.number().nullable(),
    pricedRecords: z.number(),
    unpricedRecords: z.number(),
  }),
  openRisks: z.array(z.object({ kind: z.string(), taskId: z.string().nullable(), text: z.string() })),
})
const reportReplySchema = z.object({ ok: z.literal(true), report: reportSchema })
type Report = z.infer<typeof reportSchema>
type Period = 'this-week' | 'last-week' | 'milestone'

const periods: { id: Period; name: string }[] = [
  { id: 'this-week', name: 'This week' },
  { id: 'last-week', name: 'Last week' },
  { id: 'milestone', name: 'Milestone' },
]
const names = periods.map((period) => period.name)

// The browser's zone is sent so the week is counted in the owner's calendar.
async function readReport(period: Period, milestone: string | undefined): Promise<Report> {
  const query = new URLSearchParams({
    period,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  })
  if (milestone) query.set('milestone', milestone)
  return reportReplySchema.parse(await api('report?' + query.toString())).report
}

// Dates are calendar days with no zone, so they are read and shown as UTC.
function partOf(day: string, options: Intl.DateTimeFormatOptions) {
  return new Date(day + 'T00:00:00Z').toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' })
}

function dayText(day: string) {
  return partOf(day, { day: 'numeric', month: 'long', year: 'numeric' })
}

// "14–16 December 2026"; the month and year are written once when the dates share them.
function datesOf(report: Report) {
  const { from, to } = report
  if (!from || !to) return 'The dates are not recorded yet.'
  if (from === to) return dayText(from)
  if (partOf(from, { year: 'numeric' }) !== partOf(to, { year: 'numeric' })) {
    return dayText(from) + ' – ' + dayText(to)
  }
  const year = partOf(to, { year: 'numeric' })
  if (partOf(from, { month: 'long' }) === partOf(to, { month: 'long' })) {
    const month = partOf(to, { month: 'long' })
    return `${partOf(from, { day: 'numeric' })}–${partOf(to, { day: 'numeric' })} ${month} ${year}`
  }
  const dayMonth = (day: string) => partOf(day, { day: 'numeric', month: 'long' })
  return `${dayMonth(from)} – ${dayMonth(to)} ${year}`
}

function qualityText(quality: Report['quality']) {
  const finished = quality.finished + ' finished.'
  const checks = quality.checked
    ? `${quality.passed} of ${quality.checked} checks passed.`
    : 'No checks were recorded.'
  const failed = quality.failed ? ` ${quality.failed} failed.` : ''
  const unchecked = quality.unchecked ? ` ${quality.unchecked} not checked yet.` : ''
  return `${finished} ${checks}${failed}${unchecked}`
}

function costText(cost: Report['cost']) {
  if (cost.usd === null) return 'No cost estimate is available. Prices are missing for this work.'
  const amount = cost.usd.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
  if (cost.unpricedRecords) {
    const noun = cost.unpricedRecords === 1 ? 'record' : 'records'
    return `At least ${amount} in estimated AI costs. ${cost.unpricedRecords} ${noun} had no price. This is not a bill.`
  }
  return `${amount} in estimated AI costs, based on recorded use. The actual bill may differ.`
}

function sectionsOf(report: Report): [string, string[]][] {
  return [
    ['Results', report.results.length ? report.results.map((item) => item.text) : [UNWRITTEN_TEXT]],
    ['Quality', [qualityText(report.quality)]],
    ['Cost', [costText(report.cost)]],
    [
      'Open risks',
      report.openRisks.length
        ? report.openRisks.map((risk) => risk.text)
        : ['No open risks are recorded.'],
    ],
  ]
}

// Only the title, the dates and the four sections are copied: no notes, ids or controls.
function reportText(report: Report) {
  const sections = sectionsOf(report).map(([name, lines]) => [name, ...lines].join('\n'))
  return [report.title, datesOf(report), ...sections].join('\n\n')
}

interface Loaded {
  key: string
  attempt: number
  report?: Report
  failed?: 'owner' | 'error'
}

interface Props {
  view: View
}

export function Reports({ view }: Props) {
  const { data, offline } = view
  const milestoneName = data.milestones.find((item) => item.id === data.active)?.outcomeName
  const [period, setPeriod] = useState<Period>('this-week')
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<Loaded>()
  const milestone = data.active ?? undefined
  const scoped = period === 'milestone' ? milestone : undefined
  const needsMilestone = period === 'milestone' && !milestone
  const key = period + ':' + (scoped ?? '')

  useEffect(() => {
    if (offline || needsMilestone) return
    let current = true
    readReport(period, scoped).then(
      (report) => {
        if (current) setLoaded({ key, attempt, report })
      },
      (error: unknown) => {
        // The host answers 403 to a read-only viewer; that is a rule, not a failure to retry.
        const owner = error instanceof ApiError && error.status === 403 ? 'owner' : 'error'
        if (current) setLoaded({ key, attempt, failed: owner })
      },
    )
    return () => {
      current = false
    }
  }, [period, scoped, key, attempt, offline, needsMilestone])

  const answer = loaded?.key === key && loaded.attempt === attempt ? loaded : undefined
  const choice = periods.find((item) => item.id === period)?.name ?? names[0]

  return (
    <div className="report-page">
      <ChoiceGroup
        label="Report period"
        options={names}
        value={choice}
        onChange={(name) => setPeriod(periods.find((item) => item.name === name)?.id ?? period)}
        disabled={offline}
        compact
      />
      {needsMilestone && (
        <EmptyState title="No milestone is active">
          <p>A milestone report appears once a milestone is started.</p>
        </EmptyState>
      )}
      {!needsMilestone && offline && !answer?.report && (
        <Notice>Reports are not saved in this browser. Reconnect to read them.</Notice>
      )}
      {!needsMilestone && answer?.failed === 'owner' && (
        <Notice>Read-only. To view reports, run nativ studio in a terminal.</Notice>
      )}
      {!needsMilestone && !offline && answer?.failed === 'error' && (
        <Notice error>
          This report couldn’t be loaded.{' '}
          <Button variant="link" onClick={() => setAttempt((value) => value + 1)}>
            Try again
          </Button>
        </Notice>
      )}
      {!needsMilestone && !answer && !offline && <Skeleton label="Loading report" rows={4} />}
      {answer?.report && (
        <ReportCard
          report={answer.report}
          heading={milestoneName ? `${data.project} · ${milestoneName}` : answer.report.title}
        />
      )}
    </div>
  )
}

interface CardProps {
  report: Report
  heading: string
}

function ReportCard({ report, heading }: CardProps) {
  const [status, setStatus] = useState('')
  const [manual, setManual] = useState(false)
  const text = reportText(report)

  async function copy() {
    setStatus('')
    if (!navigator.clipboard) {
      setManual(true)
      return
    }
    try {
      await navigator.clipboard.writeText(text)
      setStatus('Report copied. Nothing was sent.')
    } catch {
      setManual(true)
    }
  }

  return (
    <Card className="activity-card report-card">
      <div className="activity-intro report-intro">
        <div>
          <small>{datesOf(report)}</small>
          <h2>{heading}</h2>
        </div>
        <Button className="copy" variant="secondary" onClick={copy}>
          <Copy size={18} />
          Copy report
        </Button>
      </div>
      <div role="status">{status}</div>
      {manual && (
        <label className="report-text">
          Select and copy this text
          <textarea readOnly rows={12} value={text} onFocus={(event) => event.currentTarget.select()} />
        </label>
      )}
      <dl className="facts">
        {sectionsOf(report).map(([name, lines]) => (
          <div className="fact" key={name}>
            <dt className={name === 'Open risks' ? 'attention' : undefined}>{name}</dt>
            <dd>
              {lines.map((line, index) => (
                <p key={index}>{line}</p>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}
