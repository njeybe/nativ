import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'
import { Notice } from '../../components/ui/Notice'
import {
  askExplanation,
  decide,
  decideScreen,
  decideStyle,
  requestKey,
  reviewStatus,
  subscribeReview,
} from '../client'
import type { Explanation, RequestCard } from '../contract'
import { unmatchedLabel } from '../request-list'
import { hostOnly } from '../ReviewList'
import type { View } from '../view'
import {
  adviceText,
  advisedChoice,
  answerNames,
  riskColor,
  riskDetail,
  riskWord,
  SCREEN_RESULT,
  STYLE_FOLLOW,
  type Choice,
} from './advice'
import { ScreenEvidence, useScreenEvidence } from './ScreenEvidence'
import { TechnicalDetails } from './TechnicalDetails'
import './decisions.css'

const NO_EXPLANATION_WARNING = 'There is no plain explanation saved for this request.'

// Each kind of request reaches its own route; a style rule or a screen without its target has none.
type Route =
  | { kind: 'approval' }
  | { kind: 'style'; rule: string }
  | { kind: 'screen'; task: string; criterion: string }

function routeOf(item: RequestCard): Route | null {
  if (item.source === 'style') return item.style ? { kind: 'style', rule: item.style.rule } : null
  if (item.source === 'screen') {
    const task = item.tasks[0]
    const criterion = item.screen?.criterion
    return task && criterion ? { kind: 'screen', task, criterion } : null
  }
  return { kind: 'approval' }
}

function sendChoice(route: Route, item: RequestCard, choice: Choice, label: string, note: string) {
  if (route.kind === 'style') return decideStyle(route.rule, STYLE_FOLLOW[choice], label)
  if (route.kind === 'screen') return decideScreen(route.task, route.criterion, SCREEN_RESULT[choice], note)
  return decide(item.id, choice === 'yes' ? 'approve' : 'reject', item.version)
}

function Fact({ term, children }: { term: ReactNode; children: string }) {
  return (
    <div className="fact">
      <dt>{term}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function Confirmation({
  label,
  warning,
  onConfirm,
  onCancel,
}: {
  label: string
  warning: string
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <div className="confirm">
      <p>Confirm “{label}”?</p>
      <Notice>{warning}</Notice>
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

function NoExplanation({ item, ready }: { item: RequestCard; ready: boolean }) {
  const status = useSyncExternalStore(subscribeReview, reviewStatus)
  const asked = status.requested.includes(requestKey(item.id, item.version))
  return (
    <>
      <p>There’s no plain explanation yet. We don’t know what either choice would mean for your product.</p>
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
  const [note, setNote] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const explanation = item.explanation
  const changed = item.version !== seen
  useEffect(() => {
    heading.current?.focus()
  }, [])
  // A changed request discards the old confirmation and note before any new choice.
  useEffect(() => {
    choose(undefined)
    setNote('')
  }, [item.version])
  const route = routeOf(item)
  const evidence = useScreenEvidence(
    route?.kind === 'screen' ? route.task : null,
    route?.kind === 'screen' ? route.criterion : null,
  )
  const open =
    ready &&
    !changed &&
    !hostOnly(item) &&
    !!route &&
    (route.kind !== 'screen' || evidence.status === 'current')
  const names = answerNames(item)
  const labels = explanation ? { yes: explanation.yesLabel, no: explanation.noLabel } : names
  // A high risk or a request with no explanation repeats its consequence first; others are sent at once.
  const needsConfirm = !explanation || explanation.riskLevel === 'high'
  const warning = explanation ? riskDetail(explanation) : NO_EXPLANATION_WARNING
  const advised = explanation ? advisedChoice(explanation.advice) : undefined

  function answer(next: Choice) {
    if (!route) return
    if (needsConfirm) return choose(next)
    void sendChoice(route, item, next, labels[next], note)
    back()
  }
  function confirm() {
    if (!route || !choice) return
    void sendChoice(route, item, choice, labels[choice], note)
    back()
  }

  const noteField =
    open && route?.kind === 'screen' ? (
      <Input
        label="Note (optional)"
        maxLength={500}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
    ) : null
  const confirmation = choice && needsConfirm && (
    <Confirmation
      label={labels[choice]}
      warning={warning}
      onCancel={() => choose(undefined)}
      onConfirm={confirm}
    />
  )

  return (
    <>
      <div className="kicker">
        <Button variant="link" onClick={back}>
          <ArrowLeft size={17} />
          All requests
        </Button>
        <small>{item.affected}</small>
      </div>
      <section className="card decision-card">
        <h2 ref={heading} tabIndex={-1}>
          {explanation?.question ?? 'Decision needed'}
        </h2>
        {changed ? (
          <>
            <Notice>
              This request changed after you opened it. Review the new explanation before deciding.
            </Notice>
            <Button variant="secondary" onClick={() => setSeen(item.version)}>
              Read the latest request
            </Button>
          </>
        ) : (
          <>
            {route?.kind === 'screen' && <ScreenEvidence evidence={evidence} />}
            {explanation ? (
              <>
                {!item.matched && <Notice>{unmatchedLabel}</Notice>}
                <dl className="facts">
                  <Fact term="If you say yes">{explanation.yesEffect}</Fact>
                  <Fact term="If you say no">{explanation.noEffect}</Fact>
                  <Fact term={riskTerm(explanation)}>{riskDetail(explanation)}</Fact>
                  <Fact term="Advice">{adviceText(explanation)}</Fact>
                </dl>
                {hostOnly(item) && <Notice>Review on this computer. Nothing is decided here.</Notice>}
                {open && noteField}
                {open && !choice && (
                  <div className="actions">
                    <Button
                      variant={advised === 'yes' ? 'primary' : 'secondary'}
                      className={explanation.riskLevel === 'high' ? 'warn' : ''}
                      onClick={() => answer('yes')}
                    >
                      {explanation.yesLabel}
                    </Button>
                    <Button
                      variant={advised === 'no' ? 'primary' : 'secondary'}
                      onClick={() => answer('no')}
                    >
                      {explanation.noLabel}
                    </Button>
                  </div>
                )}
                {open && confirmation}
              </>
            ) : (
              <NoExplanation item={item} ready={ready} />
            )}
          </>
        )}
        <TechnicalDetails item={item} view={view}>
          {!changed && !explanation && open && (
            <div>
              {noteField}
              {choice ? (
                confirmation
              ) : (
                <div className="actions">
                  <Button variant="secondary" onClick={() => answer('yes')}>
                    {names.yes}
                  </Button>
                  <Button variant="secondary" onClick={() => answer('no')}>
                    {names.no}
                  </Button>
                </div>
              )}
            </div>
          )}
        </TechnicalDetails>
      </section>
    </>
  )
}

function riskTerm(explanation: Explanation): ReactNode {
  return (
    <span className="decision-risk" style={{ color: riskColor(explanation.riskLevel) }}>
      {riskWord(explanation.riskLevel)}
    </span>
  )
}
