import { Button } from '../../components/ui/Button'
import { tone } from '../tasks/TaskBoard'

type Props = {
  title: string
  words: string
  line: string
  date?: string
  decision?: string
  reviewDecision: (id: string) => void
}

// The plain face of a task or an agent: its name, its status and one or two sentences.
export function PlainTask({ title, words, line, date, decision, reviewDecision }: Props) {
  return (
    <section className="plain-task">
      <h2 id="detail-title">{title}</h2>
      <span className="task-state" data-tone={tone(words)}>
        {words}
      </span>
      <p>
        {line}
        {date && <span className="task-date"> {date}</span>}
      </p>
      {decision && (
        <Button variant="secondary" onClick={() => reviewDecision(decision)}>
          Review decision
        </Button>
      )}
    </section>
  )
}
