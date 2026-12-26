import type { ReactNode } from 'react'
import { Card } from '../../components/ui/Card'
import { Notice } from '../../components/ui/Notice'
import { stamp } from '../summary'
import { offlineText } from './job-texts'

// The line above a tool's panel: what it is, and a count or a note on the right.
export function TechnicalIntro({ icon, text, aside }: { icon: ReactNode; text: string; aside: string }) {
  return (
    <div className="technical-intro">
      <span>
        {icon}
        {text}
      </span>
      <span>{aside}</span>
    </div>
  )
}

export function TechnicalPanel({
  title,
  note,
  children,
}: {
  title: string
  note: string
  children: ReactNode
}) {
  return (
    <Card className="technical-panel">
      <div className="technical-panel-head">
        <h2>{title}</h2>
        <small>{note}</small>
      </div>
      {children}
    </Card>
  )
}

// Read-only viewers see the tool but cannot change it; `purpose` says what the tool is for.
export function ReadOnlyNotice({ purpose }: { purpose: string }) {
  return <Notice>Read-only. {purpose}, run nativ studio in a terminal.</Notice>
}

export function OfflineNotice({ at }: { at: number }) {
  return (
    <Notice error>
      {offlineText} Showing the last update from {stamp(at)}. Changes are paused.
    </Notice>
  )
}
