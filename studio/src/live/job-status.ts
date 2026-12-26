import { ApiError } from './client.ts'
import type { JobView } from './contract.ts'

// Local states come before the host's answer: starting, and lost when the start reply never came.
type LocalStatus = { state: 'idle' | 'starting' | 'lost' } | { state: 'failed'; message: string }
export type JobStatus<View extends { state: string } = JobView> = View | LocalStatus
export type Entry<View extends { state: string } = JobView> = {
  subject: string
  status: JobStatus<View>
}

export const pollMs = 1500

export function statusFor<View extends { state: string }>(
  entry: Entry<View> | undefined,
  subject: string,
): JobStatus<View> {
  return entry?.subject === subject ? entry.status : { state: 'idle' }
}

// A refusal is a real failure. A lost or unavailable reply may still have started the job.
export function startFailure<View extends { state: string }>(error: unknown): JobStatus<View> {
  if (error instanceof ApiError && error.status < 500) {
    return { state: 'failed', message: error.message }
  }
  return { state: 'lost' }
}

// Only a job that may still run, or whose start was lost, is read again; done, failed and unknown stop.
export function needsPoll(status: { state: string }) {
  return status.state === 'running' || status.state === 'lost'
}

// A lost start is read at once; a running job waits one poll interval.
export function firstPollMs(status: { state: string }) {
  return status.state === 'lost' ? 0 : pollMs
}

// The entry a read of the job leaves behind.
export function nextEntry<View extends { state: string }>(subject: string, view: View): Entry<View> {
  return { subject, status: view }
}
