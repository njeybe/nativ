import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { reviewStatus, subscribeReview } from './client'
import { decisionHistory } from './Decisions'
import { inbox } from './request-list'
import { ReviewList, UndoBanner, lowRisk } from './ReviewList'
import { DecisionCard } from './decisions/DecisionCard'
import { DecisionList } from './decisions/DecisionList'
import { EmptyState } from '../components/ui/EmptyState'
import { Notice } from '../components/ui/Notice'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/shadcn/Tabs'
import type { View } from './view'

type InboxTab = 'requests' | 'history'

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
    if (!current && !list) setReviewing(undefined)
  }, [current, list])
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
      ) : current ? (
        <DecisionCard item={current} view={view} ready={ready} back={back} />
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
            <DecisionList
              items={pending}
              ready={ready}
              onOpen={setReviewing}
              onReviewLowRisk={() => setReviewing('list')}
            />
            {!count && <EmptyState title="No decisions waiting" />}
          </TabsContent>
          {!!history.length && <TabsContent value="history">{decisionHistory(history)}</TabsContent>}
        </Tabs>
      )}
    </>
  )
}
