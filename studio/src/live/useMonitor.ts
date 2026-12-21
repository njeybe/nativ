import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, previous, remember } from './client'
import { sessionSchema } from './contract'

type Connection = 'checking' | 'pair' | 'live' | 'offline'

export function useMonitor() {
  const [initial] = useState(previous)
  const [session, setSession] = useState(initial)
  const [baseline, setBaseline] = useState(initial)
  const [status, setStatus] = useState<Connection>('checking')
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
        setStatus('live')
        return response
      } catch (err) {
        if (sequence !== request.current) return
        if (err instanceof ApiError && [401, 403, 409].includes(err.status)) {
          clear()
        } else {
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

  async function pair(code: string) {
    await api('pair', 'POST', { code })
    setStatus('checking')
    await refresh()
  }

  async function forget() {
    await api('forget', 'POST')
    clear()
  }

  return { session, baseline: baseline?.snapshot, status, cacheFailed, refresh, pair, forget, reconnect }
}
