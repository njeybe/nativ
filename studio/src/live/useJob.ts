import { useEffect, useState } from 'react'
import { ApiError, api, readJob, startJobRequest } from './client'
import type { JobKind } from './contract'
import {
  type Entry,
  firstPollMs,
  needsPoll,
  nextEntry,
  pollMs,
  startFailure,
  statusFor,
} from './job-status'

export type { JobStatus } from './job-status'

export function useJob(kind: JobKind, subject: string) {
  const [entry, setEntry] = useState<Entry>()
  const status = statusFor(entry, subject)

  useEffect(() => {
    const pending = statusFor(entry, subject)
    if (!needsPoll(pending)) return undefined
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function check() {
      try {
        const view = await readJob(kind, subject)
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
  }, [entry, kind, subject])

  async function start(path: string, body: unknown) {
    if (!navigator.onLine || status.state === 'starting' || status.state === 'running') return
    setEntry({ subject, status: { state: 'starting' } })
    try {
      setEntry({ subject, status: await startJobRequest(path, body) })
    } catch (error) {
      setEntry({ subject, status: startFailure(error) })
    }
  }

  return { status, start }
}

type Refresh = () => Promise<unknown>
export type WriteResult = { message: string; error?: boolean }

function writeFailure(error: unknown) {
  if (error instanceof ApiError && error.status < 500) return error.message
  return 'Reply lost. Check the latest state before trying again.'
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
