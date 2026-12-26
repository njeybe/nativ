import type { ReactNode } from 'react'
import { ChevronRight, Monitor } from 'lucide-react'
import { ListRow } from '../../components/ui/ListRow'
import type { RequestCard } from '../contract'
import { unmatchedLabel } from '../request-list'
import { stamp } from '../summary'
import type { View } from '../view'
import { hostOnly } from '../ReviewList'

export function TechnicalDetails({
  item,
  view,
  children,
}: {
  item: RequestCard
  view: View
  children?: ReactNode
}) {
  return (
    <details className="technical">
      <summary>
        <ChevronRight size={16} />
        Technical details
      </summary>
      <small>
        {view.data.project} · {stamp(item.raised)}
      </small>
      {hostOnly(item) && (
        <small className="flex">
          <Monitor size={16} /> Review on this computer
        </small>
      )}
      <p>
        <b>Original title</b>
        <br />
        {item.title}
      </p>
      {!item.matched && <p>{unmatchedLabel}</p>}
      {item.tasks.map((id) => {
        const task = view.data.tasks.find((t) => t.id === id)
        return task ? (
          <ListRow key={id} onClick={() => view.open({ kind: 'task', id })} description={id}>
            {task.title}
          </ListRow>
        ) : (
          <p key={id}>{id}</p>
        )
      })}
      <p>
        <b>Reason</b>
        <br />
        {item.reason || 'Not provided'}
      </p>
      <p>
        <b>Change</b>
        <br />
        {item.change || 'Not provided'}
      </p>
      <p>
        <b>Impact</b>
        <br />
        {item.impact || 'Not provided'}
      </p>
      <p>
        <b>Recommendation</b>
        <br />
        {item.recommendation ?? 'None provided'}
      </p>
      <p>
        <b>Alternatives</b>
        <br />
        {item.alternatives.join(' · ') || 'None provided'}
      </p>
      <p>
        <b>Request ID</b>
        <br />
        {item.id}
      </p>
      {children}
    </details>
  )
}
