import { Button } from '../components/ui/Button'
import { EmptyState } from '../components/ui/EmptyState'
import type { DecidedItem } from './contract'
import { inbox } from './request-list'
import { label, stamp } from './summary'
import type { View } from './view'

export function decisionHistory(history: DecidedItem[]) {
  return history.map((entry) => (
    <p key={entry.id}>
      <b>
        {entry.id} · {label(entry.decision)}
      </b>
      <br />
      {entry.actor ?? 'Actor unknown'} · <time>{stamp(entry.at)}</time>
    </p>
  ))
}

export function Decisions({ task, view }: { task?: string | null; view: View }) {
  if (!task) return <EmptyState title="No task linked to this agent" />
  const { pending, history } = inbox(view.data)
  const proposals = pending.filter((item) => item.source !== 'access' && item.tasks.includes(task))
  const decided = history.filter((item) => item.tasks.includes(task))
  if (!proposals.length && !decided.length)
    return <EmptyState title="No proposals or decisions for this task" />

  return (
    <>
      {!!proposals.length && (
        <section className="history">
          <h3>Open proposals ({proposals.length})</h3>
          {proposals.map((item) => (
            <article className="decision" key={item.id}>
              <small>
                {label(item.source)} · {item.id} · <time>{stamp(item.raised)}</time>
              </small>
              <p>
                <b>{item.title}</b>
              </p>
              {item.change && item.change !== item.title && <p>{item.change}</p>}
              {item.reason !== item.change && item.reason !== item.title && <p>{item.reason}</p>}
            </article>
          ))}
          <Button variant="secondary" onClick={() => view.open({ kind: 'requests' })}>
            View requests
          </Button>
        </section>
      )}
      {!!decided.length && (
        <section className="history">
          <h3>Decision history ({decided.length})</h3>
          {decisionHistory(decided)}
        </section>
      )}
    </>
  )
}
