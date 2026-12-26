import type { Explanation, RequestCard } from '../contract'

export type Choice = 'yes' | 'no'

/** A code style rule: yes always follows nativ's rule, no always keeps the codebase as it is. */
export const STYLE_FOLLOW = { yes: 'nativ', no: 'codebase' } as const

/** A screen: yes passes the criterion, no fails it. */
export const SCREEN_RESULT = { yes: 'pass', no: 'fail' } as const

export const NO_ADVICE = 'No recommendation supplied'

const STYLE_NAMES: Record<Choice, string> = {
  yes: "Follow nativ's rule",
  no: 'Allow matching the existing code',
}
const SCREEN_NAMES: Record<Choice, string> = { yes: 'Pass', no: 'Fail' }
const APPROVAL_NAMES: Record<Choice, string> = { yes: 'Approve', no: 'Reject' }

const RISK_WORDS: Record<Explanation['riskLevel'], string> = {
  low: 'Low risk',
  medium: 'Medium risk',
  high: 'High risk',
  unknown: 'Risk not stated',
}

// Status colours from the Studio palette: positive, attention and problem.
const RISK_COLORS: Record<Explanation['riskLevel'], string> = {
  low: 'var(--teal)',
  medium: 'var(--gold)',
  high: 'var(--coral)',
  unknown: 'var(--gold)',
}

/** The button the advice names; "none" names neither, so both keep equal weight. */
export function advisedChoice(advice: Explanation['advice']): Choice | undefined {
  if (advice === 'yes' || advice === 'no') return advice
  return undefined
}

/** The advice the owner reads: the adviser's reason, or a plain statement that there is none. */
export function adviceText(explanation: Pick<Explanation, 'advice' | 'adviceReason'>): string {
  return explanation.advice === 'none' ? NO_ADVICE : explanation.adviceReason
}

export function riskWord(level: Explanation['riskLevel']): string {
  return RISK_WORDS[level]
}

export function riskColor(level: Explanation['riskLevel']): string {
  return RISK_COLORS[level]
}

/** The undo sentence; an unknown answer says the request does not state it. */
export function reversibleText(explanation: Pick<Explanation, 'reversible' | 'reversibleNote'>): string {
  if (explanation.reversible === 'unknown') return 'The request does not state whether this can be undone.'
  return explanation.reversibleNote
}

/** The reason for the risk followed by the undo sentence, in the words the owner reads. */
export function riskDetail(explanation: Explanation): string {
  return [explanation.riskReason, reversibleText(explanation)].filter(Boolean).join(' ')
}

/** The names of the two answers: the explanation's labels when present, else the kind's own names. */
export function answerNames(item: Pick<RequestCard, 'source'>): Record<Choice, string> {
  if (item.source === 'style') return STYLE_NAMES
  if (item.source === 'screen') return SCREEN_NAMES
  return APPROVAL_NAMES
}
