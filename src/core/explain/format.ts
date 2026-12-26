// The one shape of a plain explanation: what a yes or no changes, in words a business owner can read.

export const RISK_LEVELS = ['low', 'medium', 'high'] as const;
export const REVERSIBLE_VALUES = ['yes', 'partly', 'no'] as const;
export const ADVICE_VALUES = ['yes', 'no', 'none'] as const;
/** Said only when the record does not state the level, and only by a review or a rewrite. */
export const UNKNOWN = 'unknown';
const UNKNOWN_FROMS: readonly string[] = ['review', 'rewrite'];

export type RiskLevel = (typeof RISK_LEVELS)[number] | 'unknown';
export type Reversible = (typeof REVERSIBLE_VALUES)[number] | 'unknown';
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

// Everyday brand names that look like camelCase; an optional plural s is allowed too.
const PRODUCT_NAMES = [
  'iPhone', 'iPad', 'iPod', 'iOS', 'iPadOS', 'iCloud', 'iMessage', 'eBay', 'eSIM', 'eBook',
  'macOS', 'watchOS', 'tvOS',
];

const GENERIC_LABELS = ['approve', 'reject', 'yes', 'no'];

const INTERNAL_WORDS = [
  'verify command', 'verification command', 'target files', 'worktree', 'regex', 'schema',
  'endpoint', 'refactor', 'CLI', 'API contract',
];

// "gate" and "baseline" are everyday business words, so only their internal uses are refused.
const INTERNAL_PHRASES = [
  'the gate (?:passes|passed|fails|failed)', 'quality gate', 'verification gate',
  'completion gate', 'rules baseline', 'baseline violations', 'baseline file',
];

const CAMEL_CASE_RE = new RegExp(`\\b(?!(?:${PRODUCT_NAMES.join('|')})s?\\b)[a-z]+[A-Z]\\w*\\b`);

const CODE_PATTERNS: { re: RegExp; what: string }[] = [
  { re: /\b(task|pc|esc|learn)-\d+\b/i, what: 'An id such as task-12' },
  { re: /\w\.(ts|tsx|js|jsx|mjs|cjs|json|md|py|sql|yml|yaml|css|html|sh)\b/i, what: 'A file name' },
  { re: /(?<![\w./-])[a-z][\w-]*\/[\w-]+\/[\w.-]+/i, what: 'A file path' },
  { re: /`/, what: 'A code quote' },
  { re: CAMEL_CASE_RE, what: 'A code name in camelCase' },
  { re: /\b\w+_\w+\b/, what: 'A code name in snake_case' },
  { re: /(^|\s)--[a-z]/i, what: 'A command flag' },
  { re: /\w\([^)]*\)/, what: 'A function call' },
  { re: /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/, what: 'A commit hash' },
];

const INTERNAL_WORD_RE = new RegExp(
  `\\b(${[...INTERNAL_WORDS, ...INTERNAL_PHRASES].join('|')})\\b`,
  'i',
);

export function checkWording(field: string, value: string): ExplanationFieldError[] {
  const pattern = CODE_PATTERNS.find((p) => p.re.test(value));
  if (pattern) {
    return [{ field, message: `${pattern.what} is not readable here. Describe it in plain words instead.` }];
  }
  const word = INTERNAL_WORD_RE.exec(value)?.[1];
  if (word) {
    return [{ field, message: `"${word}" is an internal term. Say what it means for the business.` }];
  }
  return [];
}

function checkText(field: string, value: unknown, limit: number): ExplanationFieldError[] {
  if (typeof value !== 'string' || !value.trim()) {
    return [{ field, message: 'Missing. Write one plain sentence.' }];
  }
  if (value.length > limit) {
    return [{ field, message: `${value.length} characters. Keep it under ${limit}.` }];
  }
  return checkWording(field, value);
}

// Words that name the work instead of the result; refused in the question and both effects only.
const WORK_PHRASES = ['the plan', 'the scope', 'clear code', 'error code', 'report is filed', 'the request'];
const WORK_WORD_RE = new RegExp(`\\b(${WORK_PHRASES.join('|')})\\b`, 'i');

function checkResultWording(field: string, value: string): ExplanationFieldError[] {
  const phrase = WORK_WORD_RE.exec(value)?.[1];
  if (!phrase) return [];
  return [{ field, message: `"${phrase}" describes the work, not the result. Say what changes for people.` }];
}

function checkResultText(field: string, value: unknown, limit: number): ExplanationFieldError[] {
  const errors = checkText(field, value, limit);
  return errors.length ? errors : checkResultWording(field, value as string);
}

function checkQuestion(value: unknown): ExplanationFieldError[] {
  const errors = checkResultText('question', value, EXPLANATION_LIMITS.question);
  if (errors.length || (value as string).trim().endsWith('?')) return errors;
  return [{ field: 'question', message: 'Must end with a question mark.' }];
}

function checkLabel(field: string, value: unknown): ExplanationFieldError[] {
  const errors = checkText(field, value, EXPLANATION_LIMITS.label);
  if (errors.length) return errors;
  if (!GENERIC_LABELS.includes((value as string).trim().toLowerCase())) return [];
  return [{ field, message: `Only "${(value as string).trim()}". Name the action instead.` }];
}

function checkLabels(yes: unknown, no: unknown): ExplanationFieldError[] {
  const errors = [...checkLabel('yesLabel', yes), ...checkLabel('noLabel', no)];
  if (errors.length || (yes as string).trim().toLowerCase() !== (no as string).trim().toLowerCase()) {
    return errors;
  }
  return [{ field: 'noLabel', message: 'Must differ from the yes label. Name each action.' }];
}

function checkChoice(field: string, value: unknown, allowed: readonly string[]): ExplanationFieldError[] {
  if (allowed.includes(value as string)) return [];
  return [{ field, message: `Must be one of: ${allowed.join(', ')}.` }];
}

/** Unknown is a choice only for a review or a rewrite; the author of a request must pick a real level. */
function choicesFor(allowed: readonly string[], from: string): readonly string[] {
  return UNKNOWN_FROMS.includes(from) ? [...allowed, UNKNOWN] : allowed;
}

/** A reason may be empty only when its level is unknown, because then there is no reason to give. */
function checkReason(field: string, value: unknown, unknownLevel: boolean): ExplanationFieldError[] {
  if (unknownLevel && value === '') return [];
  return checkText(field, value, EXPLANATION_LIMITS.reason);
}

function checkAdviceReason(advice: unknown, reason: unknown): ExplanationFieldError[] {
  if (advice === 'none') return [];
  return checkText('adviceReason', reason, EXPLANATION_LIMITS.reason);
}

/** Returns what to fix; an empty list means the explanation may be shown to the owner. */
export function checkExplanation(raw: unknown, from: string = 'request'): ExplanationFieldError[] {
  if (!raw || typeof raw !== 'object') {
    return [{ field: 'explanation', message: 'The explanation is missing.' }];
  }
  const e = raw as Record<string, unknown>;
  return [
    ...checkQuestion(e.question),
    ...checkResultText('yesEffect', e.yesEffect, EXPLANATION_LIMITS.effect),
    ...checkResultText('noEffect', e.noEffect, EXPLANATION_LIMITS.effect),
    ...checkLabels(e.yesLabel, e.noLabel),
    ...checkChoice('riskLevel', e.riskLevel, choicesFor(RISK_LEVELS, from)),
    ...checkReason('riskReason', e.riskReason, e.riskLevel === UNKNOWN),
    ...checkChoice('reversible', e.reversible, choicesFor(REVERSIBLE_VALUES, from)),
    ...checkReason('reversibleNote', e.reversibleNote, e.reversible === UNKNOWN),
    ...checkChoice('advice', e.advice, ADVICE_VALUES),
    ...checkAdviceReason(e.advice, e.adviceReason),
  ];
}

/** The risk line the owner reads; an unknown level says the request does not state it. */
export function riskLine(e: Pick<Explanation, 'riskLevel' | 'riskReason'>): string {
  if (e.riskLevel === UNKNOWN) return 'The request does not say how risky this is.';
  return `Risk: ${e.riskLevel}. ${e.riskReason}`;
}

/** The undo line the owner reads; an unknown answer says the request does not state it. */
export function reversibleLine(e: Pick<Explanation, 'reversible' | 'reversibleNote'>): string {
  if (e.reversible === UNKNOWN) return 'The request does not say whether this can be undone.';
  return `Reversible: ${e.reversible}. ${e.reversibleNote}`;
}

export const OUTCOME_LIMITS = { title: 120, result: 200, problem: 200, outcomeName: 120 } as const;

export type OutcomeTextField = keyof typeof OUTCOME_LIMITS;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Refuses a missing, too long or code-like text; undefined means the field was not given. */
export function checkOutcomeText(field: OutcomeTextField, value: string | undefined): ExplanationFieldError[] {
  if (value === undefined) return [];
  const text = value.trim();
  if (!text) return [{ field, message: 'Missing. Write one plain sentence.' }];
  if (text.length > OUTCOME_LIMITS[field]) {
    return [{ field, message: `${text.length} characters. Keep it under ${OUTCOME_LIMITS[field]}.` }];
  }
  return checkWording(field, text);
}

function isCalendarDate(text: string): boolean {
  if (!DATE_RE.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

/** A date the team gave, as YYYY-MM-DD and a real calendar day; undefined means not given. */
export function checkExpectedAt(value: string | undefined): ExplanationFieldError[] {
  if (value === undefined) return [];
  if (isCalendarDate(value.trim())) return [];
  return [{ field: 'expectedAt', message: 'Write the date as YYYY-MM-DD, a day the team really gave.' }];
}

/** One line per problem, naming the field, so the refusal says what to write. */
export function describeOutcomeErrors(errors: ExplanationFieldError[]): string {
  return errors.map((e) => `${e.field}: ${e.message}`).join(' ');
}

/** Keeps only the outcome fields the plan stores; an empty result is undefined. */
export function outcomeFrom(fields: Record<string, string | undefined>): Record<string, string> | undefined {
  const kept = Object.fromEntries(
    Object.entries(fields).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  return Object.keys(kept).length ? kept : undefined;
}
