import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { IconButton } from '../components/ui/IconButton'
import { stamp, time } from './summary'

function savedAt(at: number) {
  const today = new Date(at).toDateString() === new Date().toDateString()
  return today ? time(at) : stamp(at)
}

interface Props {
  project: string
  at: number
  offline: boolean
  refresh: () => Promise<unknown> | void
}

export function ProjectStamp({ project, at, offline, refresh }: Props) {
  const [open, setOpen] = useState(false)
  const full = new Date(at).toLocaleString()
  return (
    <div className="project-stamp" data-open={open}>
      <button
        type="button"
        className="stamp-text"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
      >
        <b>{project}</b>
        <small aria-live="off">{offline ? 'Saved ' + savedAt(at) : 'Updated ' + time(at)}</small>
        {open && <small className="stamp-full">{project + ' · ' + full}</small>}
      </button>
      <IconButton label="Refresh project" onClick={() => void refresh()}>
        <RefreshCw size={17} />
      </IconButton>
    </div>
  )
}
