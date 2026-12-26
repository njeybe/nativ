import { Button } from '../../components/ui/Button'
import { ListRow } from '../../components/ui/ListRow'
import type { RequestCard } from '../contract'
import { unmatchedLabel } from '../request-list'
import { hostOnly, lowRisk } from '../ReviewList'
import { riskColor, riskWord } from './advice'
import './decisions.css'

export function requestRowId(id: string) {
  return 'request-' + id
}

export function DecisionList({
  items,
  ready,
  onOpen,
  onReviewLowRisk,
}: {
  items: RequestCard[]
  ready: boolean
  onOpen: (id: string) => void
  onReviewLowRisk: () => void
}) {
  const eligible = items.filter(lowRisk)
  return (
    <div className="decision-list">
      {ready && !!eligible.length && (
        <Button variant="secondary" onClick={onReviewLowRisk}>
          Review low-risk changes ({eligible.length})
        </Button>
      )}
      {items.map((item) => (
        <ListRow
          key={item.id}
          id={requestRowId(item.id)}
          className="decision-row"
          onClick={() => onOpen(item.id)}
          description={rowDescription(item)}
          trailing={risk(item)}
        >
          {item.explanation?.question ?? 'No plain explanation yet'}
        </ListRow>
      ))}
    </div>
  )
}

function risk(item: RequestCard) {
  if (!item.explanation) return null
  const { riskLevel } = item.explanation
  return <span className="decision-risk" style={{ color: riskColor(riskLevel) }}>{riskWord(riskLevel)}</span>
}

function rowDescription(item: RequestCard) {
  const parts = [
    hostOnly(item) ? 'Review on this computer' : null,
    item.matched ? null : unmatchedLabel,
    item.affected,
  ]
  return parts.filter(Boolean).join(' · ')
}
