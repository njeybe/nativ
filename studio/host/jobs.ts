import { HostError } from './core.ts'

// Core work that can outlast a request: one job per kind and subject, which the browser polls.
export const JOB_KINDS = ['benchmarks', 'triage', 'refresh', 'merge'] as const
export type JobKind = (typeof JOB_KINDS)[number]

export type JobView =
  | { state: 'running' }
  | { state: 'done'; result: unknown }
  | { state: 'failed'; message: string }
  | { state: 'unknown' }

// The time Core gets for each kind; when it passes the job is unknown, never failed.
export const JOB_LIMITS: Record<JobKind, number> = {
  benchmarks: 180000,
  triage: 60000,
  refresh: 120000,
  merge: 120000,
}

const jobs = new Map<string, JobView>()

function keyOf(kind: JobKind, subject: string) {
  return kind + '\n' + subject
}

const NEVER_REACHED = ['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH']

// Only a refused or unreachable address proves a write never reached Core; any other network error is unknown.
export function neverReached(err: unknown) {
  const cause = err instanceof Error ? err.cause : undefined
  if (!(cause instanceof Error) || !('code' in cause)) return false
  return typeof cause.code === 'string' && NEVER_REACHED.includes(cause.code)
}

function failure(err: unknown): JobView {
  if (err instanceof HostError && err.code === 'core-timeout') return { state: 'unknown' }
  const message = err instanceof HostError ? err.message : 'The job could not finish.'
  return { state: 'failed', message }
}

/** Starts the work, or joins the job already running for this kind and subject. */
export function startJob(kind: JobKind, subject: string, work: () => Promise<unknown>): JobView {
  const key = keyOf(kind, subject)
  const current = jobs.get(key)
  if (current?.state === 'running') return current
  const running: JobView = { state: 'running' }
  jobs.set(key, running)
  // Only the job still current may settle, so a reply after the limit never replaces unknown.
  const settle = (next: JobView) => {
    if (jobs.get(key) === running) jobs.set(key, next)
  }
  const timer = setTimeout(() => settle({ state: 'unknown' }), JOB_LIMITS[kind])
  timer.unref()
  Promise.resolve()
    .then(work)
    .then(
      (result) => settle({ state: 'done', result }),
      (err: unknown) => settle(failure(err)),
    )
    .finally(() => clearTimeout(timer))
  return running
}

/** A job this host does not hold, such as one from before a restart, is unknown too. */
export function jobView(kind: JobKind, subject: string): JobView {
  return jobs.get(keyOf(kind, subject)) ?? { state: 'unknown' }
}
