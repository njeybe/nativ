// The one shape of a plain explanation: what a yes or no changes, in words a business owner can read.

export const RISK_LEVELS = ['low', 'medium', 'high'] as const;
export const REVERSIBLE_VALUES = ['yes', 'partly', 'no'] as const;
export const ADVICE_VALUES = ['yes', 'no', 'none'] as const;

export type RiskLevel = (typeof RISK_LEVELS)[number];
export type Reversible = (typeof REVERSIBLE_VALUES)[number];
export type Advice = (typeof ADVICE_VALUES)[number];

export interface Explanation {
  question: string;
  yesEffect: string;
  noEffect: string;
  yesLabel: string;
  noLabel: string;
  riskLevel: RiskLevel;
  riskReason: string;
  reversible: Reversible;
  reversibleNote: string;
  advice: Advice;
  adviceReason: string;
}

export interface ExplanationFieldError {
  field: string;
  message: string;
}

export const EXPLANATION_LIMITS = { question: 120, effect: 200, label: 32, reason: 200 } as const;

const GENERIC_LABELS = ['approve', 'reject', 'yes', 'no'];

const INTERNAL_WORDS = [
  'verify command', 'verification command', 'target files', 'worktree', 'regex', 'schema',
  'endpoint', 'refactor', 'gate', 'baseline', 'CLI', 'API contract',
];

const CODE_PATTERNS: { re: RegExp; what: string }[] = [
  { re: /\b(task|pc|esc|learn)-\d+\b/i, what: 'An id such as task-12' },
  { re: /\w\.(ts|tsx|js|jsx|mjs|cjs|json|md|py|sql|yml|yaml|css|html|sh)\b/i, what: 'A file name' },
  { re: /[\w-]+\/[\w-]+\/[\w.-]+/, what: 'A file path' },
  { re: /`/, what: 'A code quote' },
  { re: /\b[a-z]+[A-Z]\w*\b/, what: 'A code name in camelCase' },
  { re: /\b\w+_\w+\b/, what: 'A code name in snake_case' },
  { re: /(^|\s)--[a-z]/i, what: 'A command flag' },
  { re: /\w\([^)]*\)/, what: 'A function call' },
  { re: /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/, what: 'A commit hash' },
];

const INTERNAL_WORD_RE = new RegExp(`\\b(${INTERNAL_WORDS.join('|')})\\b`, 'i');

function checkWording(field: string, value: string): ExplanationFieldError[] {
  const pattern = CODE_PATTERNS.find((p) => p.re.test(value));
  if (pattern) {
    return [{
      field,
      message: `${field}: ${pattern.what} is not readable here. Describe it in plain words instead.`,
    }];
  }
  const word = INTERNAL_WORD_RE.exec(value)?.[1];
  if (word) {
    return [{ field, message: `${field}: "${word}" is an internal term. Say what it means for the business.` }];
  }
  return [];
}

function checkText(field: string, value: unknown, limit: number): ExplanationFieldError[] {
  if (typeof value !== 'string' || !value.trim()) {
    return [{ field, message: `${field} is missing. Write one plain sentence.` }];
  }
  if (value.length > limit) {
    return [{ field, message: `${field} is ${value.length} characters. Keep it under ${limit}.` }];
  }
  return checkWording(field, value);
}

function checkQuestion(value: unknown): ExplanationFieldError[] {
  const errors = checkText('question', value, EXPLANATION_LIMITS.question);
  if (errors.length || (value as string).trim().endsWith('?')) return errors;
  return [{ field: 'question', message: 'question must end with a question mark.' }];
}

function checkLabel(field: string, value: unknown): ExplanationFieldError[] {
  const errors = checkText(field, value, EXPLANATION_LIMITS.label);
  if (errors.length) return errors;
  if (!GENERIC_LABELS.includes((value as string).trim().toLowerCase())) return [];
  return [{ field, message: `${field} is only "${(value as string).trim()}". Name the action instead.` }];
}

function checkLabels(yes: unknown, no: unknown): ExplanationFieldError[] {
  const errors = [...checkLabel('yesLabel', yes), ...checkLabel('noLabel', no)];
  if (errors.length || (yes as string).trim().toLowerCase() !== (no as string).trim().toLowerCase()) {
    return errors;
  }
  return [{ field: 'noLabel', message: 'noLabel must differ from yesLabel. Name each action.' }];
}

function checkChoice(field: string, value: unknown, allowed: readonly string[]): ExplanationFieldError[] {
  if (allowed.includes(value as string)) return [];
  return [{ field, message: `${field} must be one of: ${allowed.join(', ')}.` }];
}

function checkAdviceReason(advice: unknown, reason: unknown): ExplanationFieldError[] {
  if (advice === 'none') return [];
  return checkText('adviceReason', reason, EXPLANATION_LIMITS.reason);
}

/** Returns what to fix; an empty list means the explanation may be shown to the owner. */
export function checkExplanation(raw: unknown): ExplanationFieldError[] {
  if (!raw || typeof raw !== 'object') {
    return [{ field: 'explanation', message: 'The explanation is missing.' }];
  }
  const e = raw as Record<string, unknown>;
  return [
    ...checkQuestion(e.question),
    ...checkText('yesEffect', e.yesEffect, EXPLANATION_LIMITS.effect),
    ...checkText('noEffect', e.noEffect, EXPLANATION_LIMITS.effect),
    ...checkLabels(e.yesLabel, e.noLabel),
    ...checkChoice('riskLevel', e.riskLevel, RISK_LEVELS),
    ...checkText('riskReason', e.riskReason, EXPLANATION_LIMITS.reason),
    ...checkChoice('reversible', e.reversible, REVERSIBLE_VALUES),
    ...checkText('reversibleNote', e.reversibleNote, EXPLANATION_LIMITS.reason),
    ...checkChoice('advice', e.advice, ADVICE_VALUES),
    ...checkAdviceReason(e.advice, e.adviceReason),
  ];
}
