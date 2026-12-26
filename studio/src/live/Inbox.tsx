import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { reviewStatus, subscribeReview } from './client'
import { decisionHistory } from './Decisions'
import { inbox } from './request-list'
import { ReviewList, UndoBanner, lowRisk } from './ReviewList'
import { DecisionCard } from './decisions/DecisionCard'
import { DecisionList, requestRowId } from './decisions/DecisionList'
import { Button } from '../components/ui/Button'
import { EmptyState } from '../components/ui/EmptyState'
import { Notice } from '../components/ui/Notice'
import { stamp } from './summary'
import type { Requests, View } from './view'

interface Props {
  view: View
  owner: boolean
  requests: Requests
  // The row to focus when a decision closes; cleared once focused.
  returnTo?: string
  onReturned: () => void
  open: (next: Requests) => void
  leave: () => void
  overview: () => void
}

export function InboxPanel({ view, owner, requests, returnTo, onReturned, open, leave, overview }: Props) {
  const status = useSyncExternalStore(subscribeReview, reviewStatus)
  const { pending, count, history } = inbox(status.fresh?.snapshot ?? view.data)
  const [past, setPast] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const allowed = owner && !view.offline && status.fresh?.owner !== false
  const ready = allowed && !status.busy && !status.needsRefresh
  const eligible = pending.filter(lowRisk)
  const current = pending.find((item) => item.id === requests.decision)
  const list = !!requests.lowRisk && eligible.length > 0
  const showPast = past
  useEffect(() => {
    heading.current?.focus()
  }, [requests.decision, status.result, status.error])
  useEffect(() => {
    if (!returnTo) return
    const row = document.getElementById(requestRowId(returnTo))
    ;(row ?? heading.current)?.focus()
    onReturned()
  }, [returnTo])
  return (
    <section className="requests-page" aria-label="Needs you">
      {!owner && <Notice>Read-only. To decide requests, run nativ studio in a terminal.</Notice>}
      {view.offline && <Notice>Last update · {stamp(view.data.at)}</Notice>}
      {allowed && status.busy && <Notice>Checking the decision on this computer…</Notice>}
      {allowed && status.error && <Notice error>{status.error}</Notice>}
      {allowed && status.needsRefresh && (
        <Notice>Studio is getting the latest state. You can decide again in a moment.</Notice>
      )}
      {allowed && status.result && <Notice>{status.result}</Notice>}
      {ready && status.batches.map((batch) => <UndoBanner key={batch.batchId} {...batch} />)}
      {ready && list ? (
        <ReviewList key={JSON.stringify(eligible)} items={eligible} back={leave} />
      ) : current ? (
        <DecisionCard item={current} view={view} ready={ready} back={leave} />
      ) : (
        <>
          <div className="kicker">
            <Button variant="link" onClick={overview}>
              <ArrowLeft size={17} />
              Overview
            </Button>
            <Button variant="link" onClick={() => setPast(!past)}>
              {showPast ? 'Your decisions' : 'Past decisions'}
              <ArrowRight size={17} />
            </Button>
          </div>
          <section className="card requests-panel">
            <small>{view.data.project}</small>
            <h2 ref={heading} tabIndex={-1}>
              Needs you
            </h2>
            {showPast ? (
              <>
                <h3>Past decisions ({history.length})</h3>
                {decisionHistory(history)}
                {!history.length && <EmptyState title="No decisions recorded" />}
              </>
            ) : (
              <>
                <DecisionList
                  items={pending}
                  ready={ready}
                  onOpen={(id) => open({ decision: id })}
                  onReviewLowRisk={() => open({ lowRisk: true })}
                />
                {!count && <EmptyState title="No decisions waiting" />}
              </>
            )}
          </section>
        </>
      )}
    </section>
  )
}
