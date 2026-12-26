import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Monitor } from 'lucide-react'
import { reviewStatus, subscribeReview } from './client'
import type { RequestCard } from './contract'
import { decisionHistory } from './Decisions'
import { inbox, unmatchedLabel } from './request-list'
import { DecisionActions, hostOnly, lowRisk, ReviewList, UndoBanner } from './ReviewList'
import { Button } from '../components/ui/Button'
import { EmptyState } from '../components/ui/EmptyState'
import { ListRow } from '../components/ui/ListRow'
import { Notice } from '../components/ui/Notice'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/shadcn/Tabs'
import { stamp } from './summary'
import type { View } from './view'

type InboxTab = 'requests' | 'history'

function OwnerDecision({ item, view }: { item: RequestCard; view: View }) {
  const sameReason = item.reason === item.change
  return (
    <section className="decision">
      <small>
        {view.data.project} · {stamp(item.raised)}
      </small>
      {hostOnly(item) && (
        <small className="flex">
          <Monitor size={16} /> Review on this computer
        </small>
      )}
      {item.change === item.title && (
        <p>
          <small>{sameReason ? 'Reason and change' : 'Change'}</small>
        </p>
      )}
      <h3>{item.title}</h3>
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
      {!sameReason && (
        <p>
          <b>Reason</b>
          <br />
          {item.reason}
        </p>
      )}
      {item.change !== item.title && (
        <p>
          <b>{sameReason ? 'Reason and change' : 'Change'}</b>
          <br />
          {item.change || 'Not provided'}
        </p>
      )}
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
    </section>
  )
}

export function InboxPanel({ view, owner }: { view: View; owner: boolean }) {
  const status = useSyncExternalStore(subscribeReview, reviewStatus)
  const { pending, count, history } = inbox(status.fresh?.snapshot ?? view.data)
  const [tab, setTab] = useState<InboxTab>('requests')
  const [reviewing, setReviewing] = useState<string>()
  const heading = useRef<HTMLHeadingElement>(null)
  const allowed = owner && !view.offline && status.fresh?.owner !== false
  const ready = allowed && !status.busy && !status.needsRefresh
  const eligible = pending.filter(lowRisk)
  const current = pending.find((item) => item.id === reviewing)
  const list = reviewing === 'list' && eligible.length > 0
  const back = () => setReviewing(undefined)
  // Falls back to the requests tab when the history it showed is gone.
  const shown = tab === 'history' && history.length ? 'history' : 'requests'
  useEffect(() => {
    if (!ready || (!current && !list)) setReviewing(undefined)
  }, [ready, current, list])
  useEffect(() => {
    heading.current?.focus()
  }, [reviewing, status.result, status.error])
  return (
    <>
      <h2 id="detail-title" tabIndex={-1} ref={heading}>
        Needs you
      </h2>
      {!owner && <Notice>Read-only. To decide requests, run nativ studio in a terminal.</Notice>}
      {allowed && status.busy && <Notice>Checking the decision on this computer…</Notice>}
      {allowed && status.error && <Notice error>{status.error}</Notice>}
      {allowed && status.needsRefresh && (
        <Notice>Waiting for a fresh snapshot before another decision.</Notice>
      )}
      {allowed && status.result && <Notice>{status.result}</Notice>}
      {ready && status.batches.map((batch) => <UndoBanner key={batch.batchId} {...batch} />)}
      {ready && list ? (
        <ReviewList key={JSON.stringify(eligible)} items={eligible} back={back} />
      ) : ready && current && !hostOnly(current) ? (
        <>
          <OwnerDecision item={current} view={view} />
          <DecisionActions key={JSON.stringify(current)} item={current} back={back} />
        </>
      ) : (
        <Tabs value={shown} onValueChange={(value) => setTab(value as InboxTab)}>
          {!!history.length && (
            <TabsList
              variant="line"
              aria-label="Needs you sections"
              style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 'var(--space-1)' }}
            >
              <TabsTrigger value="requests">Your decisions</TabsTrigger>
              <TabsTrigger value="history">Decision history ({history.length})</TabsTrigger>
            </TabsList>
          )}
          <TabsContent value="requests">
            <h3>Your decisions · {count} open</h3>
            {ready && eligible.length > 0 && (
              <Button variant="secondary" onClick={() => setReviewing('list')}>
                Review low-risk changes ({eligible.length})
              </Button>
            )}
            {pending.map((item) => (
              <div key={item.id}>
                <OwnerDecision item={item} view={view} />
                {ready && !hostOnly(item) && (
                  <Button variant="secondary" onClick={() => setReviewing(item.id)}>
                    Review
                  </Button>
                )}
              </div>
            ))}
            {!count && <EmptyState title="No decisions waiting" />}
          </TabsContent>
          {!!history.length && <TabsContent value="history">{decisionHistory(history)}</TabsContent>}
        </Tabs>
      )}
    </>
  )
}
