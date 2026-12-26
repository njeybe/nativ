import type { Explanation, RequestCard } from '../src/live/contract.ts'

export type ExplanationRead = { state: 'current' | 'stale' | 'none'; explanation: Explanation | null }

const KINDS: Record<RequestCard['source'], string> = {
  access: 'access',
  escalation: 'escalation',
  'plan-change': 'plan-change',
  lesson: 'lesson',
  screen: 'proof',
  style: 'style',
}

/** The explanation kind Core files a request under. */
export function explanationKind(source: RequestCard['source']): string {
  return KINDS[source]
}

/** A card Core can explain; a proof that could not be read has no criterion to explain. */
export function explainable(card: RequestCard): boolean {
  return card.screen?.criterion !== null
}

/** The record id inside a request id such as review/esc-1, as Core knows it. */
export function requestRaw(id: string): string {
  return id.slice(id.indexOf('/') + 1)
}

// A release that waits on an escalation for the same task is one decision, shown with the escalation.
function dedupe(requests: RequestCard[]): RequestCard[] {
  const escalated = new Set(requests.filter((r) => r.source === 'escalation').flatMap((r) => r.tasks))
  return requests.filter((r) => !(r.releasesTask && r.tasks.some((id) => escalated.has(id))))
}

function withExplanation(
  card: RequestCard,
  read: ExplanationRead | undefined,
  names: Map<string, string | null>,
): RequestCard {
  // Core answers for every id it is asked about, so a missing read means no usable explanation.
  const explanation = read?.state === 'current' ? read.explanation : null
  const first = card.tasks[0]
  return {
    ...card,
    affected: first === undefined ? null : (names.get(first) ?? null),
    explanation,
    explanationState: read?.state ?? 'none',
    approvable: explanation !== null,
    allowed: card.sensitive ? 'computer' : 'decide',
  }
}

/** The one list of decision cards: each request once, with its explanation and what may be done here. */
export function decisionCards(
  requests: RequestCard[],
  reads: Map<string, ExplanationRead>,
  names: Map<string, string | null>,
): RequestCard[] {
  return dedupe(requests).map((card) => withExplanation(card, reads.get(card.id), names))
}
