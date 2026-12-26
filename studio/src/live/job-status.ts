import { ApiError } from './client.ts'
import type { JobView } from './contract.ts'

// Local states come before the host's answer: starting, and lost when the start reply never came.
export type JobStatus = JobView | { state: 'idle' | 'starting' | 'lost' }
export type Entry = { subject: string; status: JobStatus }

export const pollMs = 1500
export const idle: JobStatus = { state: 'idle' }

export function statusFor(entry: Entry | undefined, subject: string): JobStatus {
  return entry?.subject === subject ? entry.status : idle
}

// A refusal is a real failure. A lost or unavailable reply may still have started the job.
export function startFailure(error: unknown): JobStatus {
  if (error instanceof ApiError && error.status < 500) return { state: 'failed', message: error.message }
  return { state: 'lost' }
}

// Only a job that may still run, or whose start was lost, is read again; done, failed and unknown stop.
export function needsPoll(status: JobStatus) {
  return status.state === 'running' || status.state === 'lost'
}

// A lost start is read at once; a running job waits one poll interval.
export function firstPollMs(status: JobStatus) {
  return status.state === 'lost' ? 0 : pollMs
}

// The entry a read of the job leaves behind.
export function nextEntry(subject: string, view: JobView): Entry {
  return { subject, status: view }
}
