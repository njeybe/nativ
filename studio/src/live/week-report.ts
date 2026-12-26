import { useEffect, useState } from 'react'
import { z } from 'zod'
import { ApiError, api } from './client'

const resultSchema = z.object({ taskId: z.string(), text: z.string(), completedAt: z.string() })
const costSchema = z.object({
  usd: z.number().nullable(),
  pricedRecords: z.number(),
  unpricedRecords: z.number(),
})
const riskSchema = z.object({
  kind: z.string(),
  taskId: z.string().nullable(),
  text: z.string(),
})

// The parts of a report that the week and the Reports section both show.
export const weekReportSchema = z.object({
  results: z.array(resultSchema),
  cost: costSchema,
  openRisks: z.array(riskSchema),
})
const weekReplySchema = z.object({ ok: z.literal(true), report: weekReportSchema })

export type WeekReport = z.infer<typeof weekReportSchema>
export type WeekState =
  | { status: 'loading' }
  | { status: 'ready'; report: WeekReport }
  | { status: 'unavailable' }
  | { status: 'error' }

// The calendar week in the browser's zone; the host refuses anything else.
export async function readWeek(): Promise<WeekReport> {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const query = new URLSearchParams({ period: 'this-week', timeZone: zone })
  return weekReplySchema.parse(await api('report?' + query.toString())).report
}

// A forbidden read means this view has no report; any other failure can be retried.
function failedWeek(error: unknown): WeekState {
  return error instanceof ApiError && error.status === 403
    ? { status: 'unavailable' }
    : { status: 'error' }
}

export function money(usd: number) {
  return usd.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
}

// Reads the week when online, and again after a retry or a new snapshot.
export function useWeek(offline: boolean, at: number) {
  const [week, setWeek] = useState<WeekState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (offline) return
    let current = true
    readWeek()
      .then((report) => {
        if (current) setWeek({ status: 'ready', report })
      })
      .catch((error: unknown) => {
        if (current) setWeek(failedWeek(error))
      })
    return () => {
      current = false
    }
  }, [offline, at, attempt])

  function retry() {
    setWeek({ status: 'loading' })
    setAttempt((n) => n + 1)
  }

  return { week, retry }
}
