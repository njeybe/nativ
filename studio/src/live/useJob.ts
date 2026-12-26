import { useCallback, useEffect, useState } from 'react'
import { ApiError, api, readJob, startJobRequest } from './client'
import type { JobKind, JobView } from './contract'
import {
  type Entry,
  firstPollMs,
  type JobStatus,
  needsPoll,
  nextEntry,
  pollMs,
  startFailure,
  statusFor,
} from './job-status'

export type { JobStatus } from './job-status'

// A job that is already starting or running is never started again.
function canStartJob(status: JobStatus) {
  return status.state !== 'starting' && status.state !== 'running'
}

// Reads a background job until it settles; start sends its request and keeps the reply.
export function useJobState<View extends { state: string }>(
  read: (subject: string) => Promise<View>,
  subject: string,
  canStart: (status: JobStatus<View>) => boolean,
) {
  const [entry, setEntry] = useState<Entry<View>>()
  const status = statusFor(entry, subject)

  useEffect(() => {
    const pending = statusFor(entry, subject)
    if (!needsPoll(pending)) return undefined
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function check() {
      try {
        const view = await read(subject)
        if (!stopped) setEntry(nextEntry(subject, view))
      } catch {
        if (!stopped) timer = setTimeout(check, pollMs)
      }
    }
    timer = setTimeout(check, firstPollMs(pending))
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [entry, read, subject])

  async function start(begin: () => Promise<View>) {
    if (!navigator.onLine || !canStart(status)) return
    setEntry({ subject, status: { state: 'starting' } })
    try {
      setEntry({ subject, status: await begin() })
    } catch (error) {
      setEntry({ subject, status: startFailure(error) })
    }
  }

  return { status, start }
}

export function useJob(kind: JobKind, subject: string) {
  const read = useCallback((id: string) => readJob(kind, id), [kind])
  const job = useJobState<JobView>(read, subject, canStartJob)
  return {
    status: job.status,
    start: (path: string, body: unknown) => job.start(() => startJobRequest(path, body)),
  }
}

type Refresh = () => Promise<unknown>
export type WriteResult = { message: string; error?: boolean }

const lostReply = 'Reply lost. Check the latest state before trying again.'

// A refusal says why; any other failure may still have happened on the host.
export function writeFailure(error: unknown) {
  if (error instanceof ApiError && error.status < 500) return error.message
  return lostReply
}

// A write that returns at once. Like useControl, it re-reads the state after every reply.
export function useWrite(refresh: Refresh) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<WriteResult>()

  async function send(path: string, body: unknown, success: string) {
    if (busy || !navigator.onLine) return
    setBusy(true)
    setResult(undefined)
    try {
      const reply = (await api(path, 'POST', body)) as { message?: string | null }
      setResult({ message: reply.message || success })
    } catch (error) {
      setResult({ error: true, message: writeFailure(error) })
    } finally {
      await refresh()
      setBusy(false)
    }
  }

  return { busy, result, send }
}
