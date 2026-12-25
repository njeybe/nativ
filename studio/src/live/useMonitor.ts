import { useCallback, useEffect, useRef, useState } from 'react'
import { ZodError } from 'zod'
import { api, ApiError, previous, remember } from './client'
import { sessionSchema } from './contract'

type Connection = 'checking' | 'signedOut' | 'live' | 'offline'
export type Cause = 'host' | 'core' | 'unknown' | 'core-incompatible' | 'browser-outdated'

// Only the host's own codes prove a version problem; a network failure never does.
function classify(err: unknown): Cause {
  if (err instanceof ZodError) return 'unknown'
  if (!(err instanceof ApiError)) return 'host'
  if (err.code === 'core-incompatible' || err.code === 'browser-outdated') return err.code
  return err.code === 'core-unavailable' ? 'core' : 'unknown'
}

export function useMonitor() {
  const [initial] = useState(previous)
  const [session, setSession] = useState(initial)
  const [baseline, setBaseline] = useState(initial)
  const [status, setStatus] = useState<Connection>('checking')
  const [cause, setCause] = useState<Cause>()
  const [cacheFailed, setCacheFailed] = useState(false)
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
    setStatus('signedOut')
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
      else if (!document.hidden && navigator.onLine && status !== 'signedOut') void refresh(false)
    }, 5000)
    // A signed-out tab checks again when it gets focus, so a sign-in in another tab is picked up.
    const focus = () => {
      if (status === 'signedOut') reconnect()
    }
    addEventListener('offline', offline)
    addEventListener('online', reconnect)
    addEventListener('focus', focus)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      clearInterval(timer)
      removeEventListener('offline', offline)
      removeEventListener('online', reconnect)
      removeEventListener('focus', focus)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [refresh, reconnect, clear, status])

  useEffect(() => {
    void refresh()
    return () => {
      request.current++
    }
  }, [refresh])

  async function forget() {
    await api('forget', 'POST')
    clear()
  }

  return {
    session,
    baseline: baseline?.snapshot,
    status,
    cause,
    cacheFailed,
    refresh,
    forget,
    reconnect,
  }
}
