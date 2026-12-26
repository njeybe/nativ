import { useEffect, useState, useSyncExternalStore } from 'react'
import { Button } from '../../components/ui/Button'
import { Notice } from '../../components/ui/Notice'
import { askExplanation, decide, requestKey, reviewStatus, subscribeReview } from '../client'
import type { Explanation, RequestCard } from '../contract'
import { Proofs } from '../Proofs'
import { unmatchedLabel } from '../request-list'
import { hostOnly } from '../ReviewList'
import type { View } from '../view'
import { TechnicalDetails } from './TechnicalDetails'
import './decisions.css'

type Choice = 'yes' | 'no'

function Fact({ term, children }: { term: string; children: string }) {
  return (
    <div className="fact">
      <dt>{term}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function Confirmation({
  label,
  explanation,
  onConfirm,
  onCancel,
}: {
  label: string
  explanation: Explanation
  onConfirm: () => void
  onCancel: () => void
}) {
  const high = explanation.riskLevel.toLowerCase() === 'high'
  return (
    <div className="confirm">
      <p>Confirm “{label}”?</p>
      {high && (
        <Notice>
          {explanation.riskReason} {explanation.reversibleNote}
        </Notice>
      )}
      <div className="actions">
        <Button autoFocus onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" onClick={onConfirm}>
          Confirm “{label}”
        </Button>
      </div>
    </div>
  )
}

// The adviser's text must match one button exactly; otherwise both choices keep equal weight.
function advisedChoice(explanation: Explanation | null | undefined): Choice | undefined {
  if (!explanation) return undefined
  if (explanation.advice === explanation.yesLabel) return 'yes'
  if (explanation.advice === explanation.noLabel) return 'no'
  return undefined
}

function NoExplanation({ item, ready }: { item: RequestCard; ready: boolean }) {
  const status = useSyncExternalStore(subscribeReview, reviewStatus)
  const asked = status.requested.includes(requestKey(item.id, item.version))
  return (
    <>
      <p>There’s no plain explanation yet. We don’t know what either choice would mean for your shop.</p>
      {asked ? (
        <Notice>Explanation requested. This decision is still open.</Notice>
      ) : (
        <Button
          variant="secondary"
          disabled={!ready}
          onClick={() => void askExplanation(item.id, item.version)}
        >
          {status.error ? 'Try again' : 'Ask for a simpler explanation'}
        </Button>
      )}
    </>
  )
}

export function DecisionCard({
  item,
  view,
  ready,
  back,
}: {
  item: RequestCard
  view: View
  ready: boolean
  back: () => void
}) {
  const [seen, setSeen] = useState(item.version)
  const [choice, choose] = useState<Choice>()
  const explanation = item.explanation
  const changed = item.version !== seen
  // A changed request discards the old confirmation before any new choice.
  useEffect(() => choose(undefined), [item.version])
  const allowed = ready && !hostOnly(item) && !!explanation && item.approvable !== false
  const advised = advisedChoice(explanation)
  const label = choice === 'yes' ? explanation?.yesLabel : explanation?.noLabel
  return (
    <section className="decision-card">
      <h3>{explanation?.question ?? 'Decision needed'}</h3>
      {changed ? (
        <>
          <Notice>
            This request changed after you opened it. Review the new explanation before deciding.
          </Notice>
          <Button variant="secondary" onClick={() => setSeen(item.version)}>
            Read the latest request
          </Button>
        </>
      ) : explanation ? (
        <>
          {item.screen && item.tasks[0] && <Proofs task={item.tasks[0]} />}
          {!item.matched && <Notice>{unmatchedLabel}</Notice>}
          <dl className="facts">
            <Fact term="If you say yes">{explanation.yesEffect}</Fact>
            <Fact term="If you say no">{explanation.noEffect}</Fact>
            <Fact term={`${explanation.riskLevel} risk`}>
              {`${explanation.riskReason} ${explanation.reversibleNote}`}
            </Fact>
            <Fact term="Advice">
              {explanation.adviceReason
                ? `${explanation.advice}. ${explanation.adviceReason}`
                : explanation.advice}
            </Fact>
          </dl>
          {hostOnly(item) && <Notice>Review on this computer. Nothing is decided here.</Notice>}
          {allowed && !choice && (
            <div className="actions">
              <Button
                variant={advised === 'yes' ? 'primary' : 'secondary'}
                onClick={() => choose('yes')}
              >
                {explanation.yesLabel}
              </Button>
              <Button variant={advised === 'no' ? 'primary' : 'secondary'} onClick={() => choose('no')}>
                {explanation.noLabel}
              </Button>
              <Button onClick={back}>Leave pending</Button>
            </div>
          )}
          {allowed && choice && label && (
            <Confirmation
              label={label}
              explanation={explanation}
              onCancel={() => choose(undefined)}
              onConfirm={() => {
                void decide(item.id, choice === 'yes' ? 'approve' : 'reject', item.version)
                back()
              }}
            />
          )}
        </>
      ) : (
        <NoExplanation item={item} ready={ready} />
      )}
      <TechnicalDetails item={item} view={view} />
    </section>
  )
}
