import { useEffect, useState } from 'react'
import { ServerCrash, ServerOff, WifiOff } from 'lucide-react'
import { Button } from '../components/ui/Button'
import type { Cause } from './useMonitor'
import { stamp } from './summary'

export const headlines = {
  host: 'Can’t reach the Studio host.',
  core: 'Studio can’t reach nativ Core.',
  unknown: 'Couldn’t load the project.',
}

const icons = { host: WifiOff, core: ServerCrash, unknown: ServerOff }

export function age(at: number, now: number) {
  const minutes = Math.floor((now - at) / 60000)
  if (minutes < -1) return undefined
  if (minutes < 1) return 'less than a minute'
  if (minutes < 60) return minutes + ' min'
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return hours + (hours === 1 ? ' hour' : ' hours')
  const days = Math.floor(hours / 24)
  return days + ' days'
}

export function snapshotAge(at: number, now: number) {
  const text = age(at, now)
  if (!text) return 'Snapshot from ' + stamp(at) + '. Changes are paused.'
  return 'Snapshot from ' + text + ' ago. Changes are paused.'
}

function useMinute() {
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 60000)
    return () => clearInterval(timer)
  }, [])
}

interface Props {
  cause: keyof typeof headlines
  at: number
  retry: () => void
}

export function ConnectionNotice({ cause, at, retry }: Props) {
  useMinute()
  const Icon = icons[cause]
  return (
    <div className="message connection-notice" role="status">
      <Icon size={20} aria-hidden="true" />
      <span>
        <b>{headlines[cause]}</b> <span>{snapshotAge(at, Date.now())}</span>
      </span>
      <Button variant="secondary" onClick={retry}>
        Try again
      </Button>
    </div>
  )
}

export function isVersionCause(cause?: Cause) {
  return cause === 'core-incompatible' || cause === 'browser-outdated'
}
