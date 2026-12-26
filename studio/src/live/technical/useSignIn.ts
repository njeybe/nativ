import { useEffect, useState } from 'react'
import { api } from '../client'
import {
  canStart,
  type Entry,
  firstPollMs,
  needsPoll,
  nextEntry,
  pollMs,
  signInCommand,
  signInReplySchema,
  startFailure,
  statusFor,
  type SignInView,
} from './sign-in-steps'

async function readSignIn(provider: string): Promise<SignInView> {
  const query = new URLSearchParams({ provider })
  return signInReplySchema.parse(await api('providers/connect?' + query.toString())).job
}

async function startSignIn(provider: string): Promise<SignInView> {
  return signInReplySchema.parse(await api('providers/connect', 'POST', { provider })).job
}

// The sign-in runs in the background on the host; its state is read until it settles.
export function useSignIn(provider: string) {
  const [entry, setEntry] = useState<Entry>()
  const status = statusFor(entry, provider)

  useEffect(() => {
    const pending = statusFor(entry, provider)
    if (!needsPoll(pending)) return undefined
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function check() {
      try {
        const view = await readSignIn(provider)
        if (!stopped) setEntry(nextEntry(provider, view))
      } catch {
        if (!stopped) timer = setTimeout(check, pollMs)
      }
    }
    timer = setTimeout(check, firstPollMs(pending))
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [entry, provider])

  async function start() {
    if (!navigator.onLine || !canStart(status)) return
    setEntry({ provider, status: { state: 'starting' } })
    try {
      setEntry({ provider, status: await startSignIn(provider) })
    } catch (error) {
      setEntry({ provider, status: startFailure(error) })
    }
  }

  return { status, command: signInCommand(provider), start }
}
