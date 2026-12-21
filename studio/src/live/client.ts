import { sessionSchema, type Session } from './contract.ts'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function api(path: string, method = 'GET', payload?: unknown): Promise<unknown> {
  const result = await fetch('/api/' + path, {
    method,
    body: payload === undefined ? undefined : JSON.stringify(payload),
    headers: { 'X-Studio': '1', 'Content-Type': 'application/json' },
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
    signal: AbortSignal.timeout(method === 'PUT' ? 35000 : 22000),
  })
  if (!result.headers.get('content-type')?.includes('application/json'))
    throw Error('Studio host unavailable.')
  const data = await result.json()
  if (!result.ok) throw new ApiError(result.status, data.error || 'The host declined this request.')
  return data
}

const cacheKey = 'nativ-studio.live.snapshot.v1'
export function previous(): Session | undefined {
  try {
    const cached = localStorage.getItem(cacheKey)
    if (!cached) return
    const parsed = sessionSchema.safeParse(JSON.parse(cached))
    if (parsed.success && parsed.data.expires > Date.now()) return parsed.data
    localStorage.removeItem(cacheKey)
  } catch {
    return undefined
  }
}

export function remember(session?: Session) {
  try {
    if (session) {
      const snapshot = { ...session.snapshot, models: [] }
      localStorage.setItem(
        cacheKey,
        JSON.stringify({ ...session, snapshot, canEdit: false, pushKey: null }),
      )
    } else localStorage.removeItem(cacheKey)
    return true
  } catch {
    return false
  }
}
