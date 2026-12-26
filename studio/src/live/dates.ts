import { sameDay } from './activity/history'
import { time } from './summary'

const DAY = 24 * 60 * 60 * 1000

// Today shows the time, yesterday its name, and older moments what `older` gives.
export function dayWord(at: number, now: number, older: (at: number) => string) {
  if (sameDay(at, now)) return time(at)
  if (sameDay(at, now - DAY)) return 'Yesterday'
  return older(at)
}

// A day and month, as "18 December".
export function dayAndMonth(at: number) {
  return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })
}
