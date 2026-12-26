import { useEffect, useState } from 'react'
import { ApiError, api, readJob, startJobRequest } from './client'
import type { JobKind, JobView } from './contract'

// Local states come before the host's answer: starting, and lost when the start reply never came.
export type JobStatus = JobView | { state: 'idle' | 'starting' | 'lost' }
type Entry = { subject: string; status: JobStatus }

const pollMs = 1500
const idle: JobStatus = { state: 'idle' }

function statusFor(entry: Entry | undefined, subject: string): JobStatus {
  return entry?.subject === subject ? entry.status : idle
}

// A refusal is a real failure. A lost or unavailable reply may still have started the job.
function startFailure(error: unknown): JobStatus {
  if (error instanceof ApiError && error.status < 500) return { state: 'failed', message: error.message }
  return { state: 'lost' }
}

export function useJob(kind: JobKind, subject: string) {
  const [entry, setEntry] = useState<Entry>()
  const status = statusFor(entry, subject)

  useEffect(() => {
    const pending = statusFor(entry, subject)
    if (pending.state !== 'running' && pending.state !== 'lost') return undefined
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function check() {
      try {
        const view = await readJob(kind, subject)
        if (!stopped) setEntry({ subject, status: view })
      } catch {
        if (!stopped) timer = setTimeout(check, pollMs)
      }
    }
    timer = setTimeout(check, pending.state === 'lost' ? 0 : pollMs)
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
