import { useEffect, useState, useRef } from 'react'
import { Button } from '../components/ui/Button'
import { Notice } from '../components/ui/Notice'
import { bulk, decide, undo } from './client'
import type { RequestCard } from './contract'
import { stamp } from './summary'

export function hostOnly(item: RequestCard) {
  // The host replaces unavailable details and caps display text at 400 characters.
  return (
    item.sensitive ||
    item.source === 'access' ||
    !item.change ||
    item.change.length >= 400 ||
    /^Open (this request|the change|the lesson) on the host/.test(item.change) ||
    (item.source === 'plan-change' &&
      /Change the verification command|Replace the acceptance map/.test(item.change))
  )
}

export function lowRisk(item: RequestCard) {
  if (hostOnly(item)) return false
  if (item.source === 'lesson') return true
  // Only the host has the raw change keys and makes the final eligibility check.
  return (
    item.source === 'plan-change' &&
    item.change
      .split('; ')
      .every((part) => part.startsWith('Add dependencies: ') || part.startsWith('Notes: '))
  )
}

export function DecisionActions({ item, back }: { item: RequestCard; back: () => void }) {
  const [choice, choose] = useState<'approve' | 'reject'>()
  if (choice)
    return (
      <>
        <p>{choice === 'approve' ? 'Approve' : 'Reject'} this change?</p>
        <Button
          autoFocus
          variant="primary"
          onClick={() => {
            void decide(item.id, choice, item.version)
            back()
          }}
        >
          {choice === 'approve' ? 'Confirm approval' : 'Confirm rejection'}
        </Button>
        <Button onClick={() => choose(undefined)}>Cancel</Button>
      </>
    )
  return (
    <>
      <Button variant="primary" onClick={() => choose('approve')}>
        Approve
      </Button>
      <Button variant="secondary" onClick={() => choose('reject')}>
        Reject
      </Button>
      <Button onClick={back}>Leave pending</Button>
    </>
  )
}

export function UndoBanner({
  batchId,
  until,
  count,
}: {
  batchId: string
  until: number
  count: number
}) {
  const [expired, expire] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => expire(true), until - Date.now())
    return () => clearTimeout(timer)
  }, [until])
  if (expired || until <= Date.now()) return null
  return (
    <Notice>
      {count} approved · Undo until {stamp(until)}{' '}
      <Button variant="secondary" onClick={() => void undo(batchId)}>
        Undo
      </Button>
    </Notice>
  )
}

export function ReviewList({ items, back }: { items: RequestCard[]; back: () => void }) {
  const [selected, select] = useState<string[]>([])
  const [confirm, setConfirm] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  return (
    <>
      <h3 tabIndex={-1} ref={heading}>
        Low-risk changes
      </h3>
      <Button onClick={back}>Back to requests</Button>
      {items.map((item) => {
        const checked = selected.includes(item.id)
        return (
          <section className="decision" key={item.id}>
            <label>
              <input
                type="checkbox"
                checked={checked}
                disabled={confirm || (!checked && selected.length >= 100)}
                style={{ accentColor: 'var(--selection)' }}
                onChange={() =>
                  select(checked ? selected.filter((id) => id !== item.id) : [...selected, item.id])
                }
              />{' '}
              <b>{item.title}</b>
            </label>
            <p>{item.tasks.join(', ')}</p>
            {item.title !== item.change && <p>{item.change}</p>}
            <p>{item.reason}</p>
            <small>{item.impact}</small>
          </section>
        )
      })}
      {confirm ? (
        <>
          <Button
            variant="primary"
            onClick={() => {
              void bulk(selected)
              back()
            }}
          >
            Confirm approval ({selected.length})
          </Button>
          <Button onClick={() => setConfirm(false)}>Cancel</Button>
        </>
      ) : (
        <Button variant="primary" disabled={!selected.length} onClick={() => setConfirm(true)}>
          Approve selected ({selected.length})
        </Button>
      )}
    </>
  )
}
