export const windows = [10, 15, 30] as const
export type Window = (typeof windows)[number]

export interface Span {
  left: number
  width: number
}

const minute = 60000

// Percent of the window covered by a run. Null when the run lies outside the window.
export function runSpan(started: number, ended: number, at: number, minutes: number): Span | null {
  const first = at - minutes * minute
  if (started > at) return null
  // A last report before the start is clock skew: show the start as a point.
  const last = Math.min(Math.max(ended, started), at)
  if (last < first) return null
  const from = Math.max(started, first)
  const total = at - first
  return { left: (100 * (from - first)) / total, width: (100 * (last - from)) / total }
}

export function axisTicks(at: number, minutes: number) {
  const intervals = minutes === 10 ? 2 : 3
  const first = at - minutes * minute
  return Array.from({ length: intervals + 1 }, (_, i) => first + (i * minutes * minute) / intervals)
}
