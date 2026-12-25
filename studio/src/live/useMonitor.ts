import { useCallback, useEffect, useRef, useState } from 'react'
import { z, ZodError } from 'zod'
import { api, ApiError, previous, remember } from './client'
import { accessSchema, sessionSchema } from './contract'

type Connection = 'checking' | 'pair' | 'live' | 'offline'
export type Cause = 'host' | 'core' | 'unknown' | 'core-incompatible' | 'browser-outdated'
export type Invite = z.infer<typeof inviteSchema>

const inviteSchema = z.strictObject({ code: z.string().regex(/^\d{8}$/), access: accessSchema })

// Only the host's own codes prove a version problem; a network failure never does.
function classify(err: unknown): Cause {
  if (err instanceof ZodError) return 'unknown'
  if (!(err instanceof ApiError)) return 'host'
  if (err.code === 'core-incompatible' || err.code === 'browser-outdated') return err.code
  return err.code === 'core-unavailable' ? 'core' : 'unknown'
}

// Read a scanned pairing link once, then remove it so the code never stays in the address bar.
function takeInvite(): Invite | undefined {
  const params = new URLSearchParams(location.hash.slice(1))
  if (!params.has('pair')) return undefined
  history.replaceState(history.state, '', location.pathname + location.search)
  const parsed = inviteSchema.safeParse({ code: params.get('pair'), access: params.get('access') })
  return parsed.success ? parsed.data : undefined
}

// Read at module load: StrictMode runs state initializers twice, and the second read would miss it.
const launchInvite = takeInvite()

export function useMonitor() {
  const [initial] = useState(previous)
  const [session, setSession] = useState(initial)
  const [baseline, setBaseline] = useState(initial)
  const [status, setStatus] = useState<Connection>('checking')
  const [cause, setCause] = useState<Cause>()
  const [cacheFailed, setCacheFailed] = useState(false)
  // The link waits for the host's answer; a session that still works drops it.
  const [invite, setInvite] = useState(launchInvite)
  const latest = useRef(initial)
  const request = useRef(0)
  const pending = useRef(false)

  const clear = useCallback(() => {
    request.current++
    pending.current = false
    latest.current = undefined
    setSession(undefined)
    setBaseline(undefined)
    setCacheFailed(!remember())
    setCause(undefined)
    setStatus('pair')
  }, [])

  const refresh = useCallback(
    async (force = true) => {
      if (pending.current && !force) return
      const sequence = ++request.current
      pending.current = true
      try {
        if (!navigator.onLine) throw Error('Offline')
        const response = sessionSchema.parse(await api('snapshot'))
        if (sequence !== request.current || document.hidden) return
        if (response.expires <= Date.now()) {
          clear()
          return
        }
        if (latest.current?.device !== response.device) setBaseline(response)
        latest.current = response
        setSession(response)
        setCacheFailed(!remember(response))
        setCause(undefined)
        setStatus('live')
        setInvite(undefined)
        return response
      } catch (err) {
        if (sequence !== request.current) return
        if (err instanceof ApiError && [401, 403, 409].includes(err.status)) {
          clear()
        } else {
          setCause(classify(err))
          setStatus('offline')
        }
      } finally {
        if (sequence === request.current) pending.current = false
      }
    },
    [clear],
  )

  const reconnect = useCallback(() => {
    setStatus('checking')
    void refresh()
  }, [refresh])

  useEffect(() => {
    const offline = () => {
      request.current++
      pending.current = false
      setCause('host')
      setStatus('offline')
    }
    function visibility() {
      if (document.hidden) {
        request.current++
        pending.current = false
        return
      }
      setBaseline(latest.current)
      reconnect()
    }
    const timer = window.setInterval(() => {
      if (latest.current && latest.current.expires <= Date.now()) clear()
      else if (!document.hidden && navigator.onLine && status !== 'pair') void refresh(false)
    }, 5000)
    addEventListener('offline', offline)
    addEventListener('online', reconnect)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      clearInterval(timer)
      removeEventListener('offline', offline)
      removeEventListener('online', reconnect)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [refresh, reconnect, clear, status])

  useEffect(() => {
    void refresh()
    return () => {
      request.current++
    }
  }, [refresh])

  async function pair(code: string, access?: Invite['access']) {
    await api('pair', 'POST', { code, access })
    setInvite(undefined)
    setStatus('checking')
    await refresh()
  }

  async function forget() {
    await api('forget', 'POST')
    clear()
  }

  function dismissInvite() {
    setInvite(undefined)
  }

  return {
    session,
    baseline: baseline?.snapshot,
    status,
    cause,
    cacheFailed,
    invite,
    refresh,
    pair,
    dismissInvite,
    forget,
    reconnect,
  }
}
