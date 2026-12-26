import { z } from 'zod'
import {
  decisionSchema,
  jobReplySchema,
  STUDIO_CLIENT,
  sessionSchema,
  type JobKind,
  type JobView,
  type RequestCard,
  type Session,
} from './contract.ts'

export class ApiError extends Error {
  status: number
  code?: string
  retryAfter?: number
  constructor(status: number, message: string, code?: string, retryAfter?: number) {
    super(message)
    this.status = status
    this.code = code
    this.retryAfter = retryAfter
  }
}

export async function api(path: string, method = 'GET', payload?: unknown): Promise<unknown> {
  const result = await fetch('/api/' + path, {
    method,
    body: payload === undefined ? undefined : JSON.stringify(payload),
    headers: {
      'X-Studio': '1',
      'X-Studio-Client': String(STUDIO_CLIENT),
      'Content-Type': 'application/json',
    },
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
    signal: AbortSignal.timeout(method === 'PUT' ? 35000 : 22000),
  })
  if (!result.headers.get('content-type')?.includes('application/json'))
    throw Error('Studio unavailable.')
  const data = await result.json()
  if (!result.ok) {
    const code = typeof data.code === 'string' ? data.code : undefined
    const retryAfter = typeof data.retryAfter === 'number' ? data.retryAfter : undefined
    const message = data.error || 'Studio declined this request.'
    throw new ApiError(result.status, message, code, retryAfter)
  }
  return data
}

// Reads the state of the job for one kind and subject; the host answers unknown when it holds none.
export async function readJob(kind: JobKind, subject: string): Promise<JobView> {
  const query = new URLSearchParams({ kind, subject })
  return jobReplySchema.parse(await api('jobs?' + query.toString())).job
}

// Starts a job route. The reply carries the job the host now holds, which may already be running.
export async function startJobRequest(path: string, body: unknown): Promise<JobView> {
  return jobReplySchema.parse(await api(path, 'POST', body)).job
}

const cacheKey = 'nativ-studio.live.snapshot.v1'
// A fresh sign-in link must never show a snapshot saved for another project.
function dropSnapshotForNewSignIn() {
  const url = new URL(location.href)
  if (url.searchParams.get('opened') !== '1') return
  try {
    localStorage.removeItem(cacheKey)
  } catch {
    // Storage is blocked, so there is nothing saved to drop.
  }
  url.searchParams.delete('opened')
  history.replaceState(history.state, '', url.pathname + url.search + url.hash)
}

export function previous(): Session | undefined {
  dropSnapshotForNewSignIn()
  try {
    const cached = localStorage.getItem(cacheKey)
    if (!cached) return
    const parsed = sessionSchema.safeParse(JSON.parse(cached))
    if (parsed.success) return parsed.data
    localStorage.removeItem(cacheKey)
  } catch {
    return undefined
  }
}

let generation = 0
export function remember(session?: Session) {
  if (!session) {
    generation++
    review = { batches: [], requested: [] }
    listeners.forEach((notify) => notify())
  } else if (review.needsRefresh || (review.fresh && session.snapshot.at >= review.fresh.snapshot.at)) {
    updateReview({ fresh: undefined, needsRefresh: false })
  }
  try {
    if (session) {
      const snapshot = { ...session.snapshot, models: [] }
      localStorage.setItem(
        cacheKey,
        JSON.stringify({
          ...session,
          snapshot,
          canEdit: false,
          providers: undefined,
        }),
      )
    } else localStorage.removeItem(cacheKey)
    return true
  } catch {
    return false
  }
}

type TaskState = { id: string; state: 'running' | 'waiting' | 'blocked' | 'done' | 'dropped' }
type Batch = { batchId: string; until: number; count: number }
type ReviewStatus = {
  busy?: boolean
  error?: string
  result?: string
  fresh?: Session
  needsRefresh?: boolean
  batches: Batch[]
  // Keys of requests whose simpler explanation Core has confirmed, as id and version.
  requested: string[]
}

// Keep outstanding writes and undo windows across inspector navigation.
let review: ReviewStatus = { batches: [], requested: [] }
const listeners = new Set<() => void>()
export const reviewStatus = () => review
export function subscribeReview(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function updateReview(patch: Partial<ReviewStatus>) {
  review = { ...review, ...patch }
  listeners.forEach((notify) => notify())
}

function states(tasks: TaskState[]) {
  return tasks
    .map(({ id, state }) => id + ' is ' + (state === 'blocked' ? 'still blocked' : state) + '.')
    .join(' ')
}

async function submit(write: () => Promise<Partial<ReviewStatus>>) {
  if (review.busy || review.needsRefresh || !navigator.onLine) return
  const session = generation
  updateReview({ busy: true, error: undefined, result: undefined })
  try {
    const outcome = await write()
    if (session === generation) updateReview(outcome)
  } catch (error) {
    if (session !== generation) return
    updateReview({
      error:
        error instanceof ApiError && error.status < 500
          ? error.message
          : 'Reply lost. Check the latest requests and history before trying again.',
    })
  }
  if (session !== generation) return
  try {
    const fresh = sessionSchema.parse(await api('snapshot'))
    if (session === generation) updateReview({ fresh, busy: false })
  } catch {
    if (session === generation) updateReview({ busy: false, needsRefresh: true })
  }
}

export function decide(id: string, decision: 'approve' | 'reject', version: string | null) {
  return submit(async () => {
    const reply = (await api('decide', 'POST', { id, decision, version })) as {
      message: string
      tasks: TaskState[]
    }
    const action = decision === 'approve' ? 'Approval' : 'Rejection'
    return { result: action + ' recorded. ' + reply.message + ' ' + states(reply.tasks) }
  })
}

// A screen decision goes to its own route with the criterion it judges, never to the general decide route.
export function decideScreen(task: string, criterion: string, result: 'pass' | 'fail', note: string) {
  return submit(async () => {
    const payload = decisionSchema.parse({ task, criterion, result, note: note.trim() || undefined })
    await api('proofs/decide', 'POST', payload)
    return { result: result === 'pass' ? 'Pass recorded.' : 'Fail recorded.' }
  })
}

// A code style rule goes to its own route; the label names the answer the owner chose.
export function decideStyle(rule: string, follow: 'nativ' | 'codebase', label: string) {
  return submit(async () => {
    await api('style/decide', 'POST', { rule, follow })
    return { result: 'Code style rule recorded: ' + label + '.' }
  })
}

export function bulk(selected: RequestCard[]) {
  const items = selected.map(({ id, version }) => ({ id, version }))
  return submit(async () => {
    const reply = (await api('review/bulk', 'POST', { items })) as {
      batchId: string | null
      undoUntil: string | null
      approved: string[]
      skipped: { id: string; reason: string }[]
      tasks: TaskState[]
    }
    const count = reply.approved.length
    const batches = review.batches.filter((batch) => batch.until > Date.now())
    if (reply.batchId && reply.undoUntil)
      batches.push({ batchId: reply.batchId, until: Date.parse(reply.undoUntil), count })
    const skipped = reply.skipped.map((item) => item.id + ' skipped. ' + item.reason).join(' ')
    return { batches, result: count + ' approved. ' + skipped + ' ' + states(reply.tasks) }
  })
}

// Shows "Explanation requested" only after Core accepts the request for this version.
export function askExplanation(id: string, version: string | null) {
  return submit(async () => {
    await api('explanations/request', 'POST', { id, version })
    const requested = [...review.requested, requestKey(id, version)]
    return { requested }
  })
}

export function requestKey(id: string, version: string | null) {
  return id + '@' + (version ?? '')
}

export function undo(batchId: string) {
  return submit(async () => {
    const reply = (await api('review/bulk/undo', 'POST', { batchId })) as {
      reverted: string[]
      failed: number
    }
    return {
      batches: review.batches.filter((batch) => batch.batchId !== batchId),
      result: reply.reverted.length + ' reverted. ' + reply.failed + ' failed.',
    }
  })
}

// Key changes. The key is passed once, to one request, and is never stored here.
export type KeyAction = 'save' | 'remove'
const keyReply = z.object({ ok: z.boolean(), outcome: z.string().optional() })

export async function requestKeyCode(action: KeyAction, provider: string) {
  await api('providers/code', 'POST', { action, provider })
}

// The reply says whether the change is unknown; the key is then never sent again on its own.
export async function saveKey(provider: string, key: string, code: string) {
  const reply = keyReply.parse(await api('providers/key', 'POST', { provider, key, code }))
  return reply.outcome === 'unknown' ? 'unknown' : 'saved'
}

export async function removeKey(provider: string, code: string) {
  const reply = keyReply.parse(await api('providers/remove', 'POST', { provider, code }))
  return reply.outcome === 'unknown' ? 'unknown' : 'removed'
}
