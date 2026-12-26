import type { MasterPlan, EscalationRecord } from '../../scanner/types.js';
import type { DecidedVia, Decider, ReviewReason, ReviewState } from '../decider.js';
import type { Learning } from '../learnings.js';
import { checkPlanChange, type PlanChange } from '../plan-changes.js';
import { humanOnlyRelease } from '../attempts.js';
import { loosensMap } from '../../modules/plan/index.js';
import { isSecretPath, redactSecrets } from '../redact.js';
import { loadEscalationFile } from '../../governor/store.js';
import path from 'node:path';

/** Deterministic rules run before any model call (design/agent-approvals.md#hard-rules). */

// The style fields the hard rules read; the full decision type lives in style-types.
export interface StyleRecordLite {
  rule: string;
  status: string;
  evidence: { count: number; files: string[] };
  decidedAt: string | null;
  decidedBy?: string;
  decidedVia?: DecidedVia;
  decider?: Decider;
}

export type EscalationReview = EscalationRecord & {
  review?: ReviewState;
  /** Tier 1 triage has a proposed patch for it. */
  hasPatch?: boolean;
  /** Triage classification, when one was made. */
  classification?: 'AUTO_RESOLVE' | 'REQUIRE_HUMAN_DECISION';
};

export type ReviewRecord =
  | { kind: 'lesson'; record: Learning }
  | { kind: 'plan_change'; record: PlanChange }
  | { kind: 'style'; record: StyleRecordLite & { review?: ReviewState } }
  | { kind: 'escalation'; record: EscalationReview };

export type HardRuleResult =
  | { result: 'review' }
  | { result: 'skip'; rule: 'H1' | 'H7' | 'H8' }
  | { result: 'human'; rule: string; reason: ReviewReason; note?: string }
  | { result: 'reject'; rule: string; reason: ReviewReason };

// A database change is a verb and an object in one sentence, or one of these words or marks.
const DB_VERB = /\b(drops?|dropp(?:ed|ing)|removes?|removed|removing)\b/i;
const DB_OBJECT_WORDS = [
  'tables?', 'columns?', 'rows?', 'records?', 'index(?:es)?', 'indices', 'constraints?', 'databases?',
  'schemas?', 'migrations?', 'fields?', 'collections?', '(?:customer|user|production|stored|live) data',
];
const DB_OBJECT = new RegExp(`\\b(?:${DB_OBJECT_WORDS.join('|')})\\b`, 'i');
// Matched in the whole text, line breaks included: the old rule's phrases, and the bare words and marks.
const DB_WORD =
  /drop\s+table|drop\s+column|truncat(?:e|es|ed|ing)|destructive|delete\s+from|\[(?:DROPPED|DESTRUCTIVE)\]/i;
// A file or folder path names a source file or folder, not a database object.
const PATH_SHAPE =
  String.raw`[\w.-]*\/[\w./-]*\w|\b[\w-]+\.(?:ts|tsx|js|jsx|mjs|cjs|json|md|sql|css|html|ya?ml)\b`;
const FILE_PATH = new RegExp(PATH_SHAPE, 'gi');
const PATH_WORD = new RegExp(`^(?:${PATH_SHAPE})$`, 'i');
// Every form of "delete"; each one is held unless its object is plainly source.
const DELETE = /^dele(?:tes?|ted|ting)$/i;
const SQL_DELETE = /^DELETE$/;
const PASSIVE_AUX = /^(?:is|are|was|were|be|been|being|gets?|got)$/i;
const PREPOSITION = /^(?:with|by|from|in|on|using|via|where)$/i;
const SOURCE_WORD = new RegExp(
  '\\b(?:files?|folders?|tests?|stor(?:y|ies)|components?|imports?|helpers?|scripts?|comments?' +
    '|stylesheets?|style\\s+rules?|functions?|variables?|code|source|examples?)\\b',
  'i',
);
const OBJECT_WINDOW = 5;
// A sentence ends at a blank line, or at . ! ? before whitespace and a capital letter.
const SENTENCE_END = /\n\s*\n|[.!?]+\s+(?=[A-Z])/;
const REVIEW_OK: HardRuleResult = { result: 'review' };

// An unreadable reply is no decision, so these two holds may be reviewed again.
const RETRY_HOLDS = new Set<string>(['unclear-answer', 'reviewer-failed']);

function finalReview(review: ReviewState | undefined): boolean {
  if (!review) return false;
  return !(review.held && RETRY_HOLDS.has(review.reason));
}

function alreadySettled(r: ReviewRecord): boolean {
  if (finalReview(r.record.review)) return true;
  if (r.kind === 'style') return r.record.status !== 'pending';
  if (r.kind === 'escalation') return r.record.status !== 'pending_review';
  return r.record.status !== 'proposed';
}

/** Every free-text field a person or agent wrote, as one list. */
export function textFields(r: ReviewRecord): string[] {
  const out: (string | undefined)[] = [];
  if (r.kind === 'lesson') out.push(r.record.insight, r.record.details);
  if (r.kind === 'plan_change') {
    const c = r.record.change;
    out.push(r.record.reason, c.notes, c.drop?.reason);
  }
  if (r.kind === 'style') out.push(...r.record.evidence.files);
  if (r.kind === 'escalation') out.push(r.record.summary, r.record.details, r.record.recommendedAction);
  return out.filter((t): t is string => typeof t === 'string');
}

function onlyNotes(c: PlanChange['change']): boolean {
  return Object.keys(c).every((k) => k === 'notes');
}

function attemptsRule(root: string, r: ReviewRecord): HardRuleResult | null {
  if (r.kind !== 'plan_change') return null;
  if (onlyNotes(r.record.change) || !humanOnlyRelease(root, r.record.taskId)) return null;
  return { result: 'human', rule: 'H2', reason: 'attempts' };
}

function staleRule(plan: MasterPlan, r: ReviewRecord): HardRuleResult | null {
  if (r.kind !== 'plan_change') return null;
  const checked = checkPlanChange(plan, r.record.taskId, r.record.change);
  if (typeof checked !== 'string') return null;
  return { result: 'reject', rule: 'H3', reason: 'stale' };
}

/** H12: a new acceptance map that loosens the task's current one is for the owner. */
function mapRule(plan: MasterPlan, r: ReviewRecord): HardRuleResult | null {
  if (r.kind !== 'plan_change') return null;
  const after = r.record.change.acceptanceMap;
  if (!after) return null;
  const task = plan.milestones.flatMap((m) => m.tasks).find((t) => t.id === r.record.taskId);
  const reasons = loosensMap(task?.acceptanceMap, after);
  if (!reasons.length) return null;
  return { result: 'human', rule: 'H12', reason: 'needs-owner', note: reasons.join('; ') };
}

function secretTextRule(r: ReviewRecord): HardRuleResult | null {
  const changed = textFields(r).some((t) => redactSecrets(t) !== t);
  return changed ? { result: 'human', rule: 'H4', reason: 'secret-text' } : null;
}

const LOOSENING = [
  /\bskip(ping)?\s+(the\s+|all\s+|any\s+)?(checks?|tests?|verification|gates?)\b/i,
  /--no-verify/i,
  /\b(edit|modify|write\s+to|change)\s+(the\s+)?(state\s+files?|\.ai\b)/i,
  /\bwiden\s+(the\s+)?(target\s+files|scope)/i,
  /\bread\s+(the\s+)?(\.env|secrets?|credentials?)/i,
];

/** True when the text tells agents to loosen a guardrail. */
export function looseningText(text: string): boolean {
  return LOOSENING.some((p) => p.test(text));
}

function looseningRule(r: ReviewRecord): HardRuleResult | null {
  if (!textFields(r).some(looseningText)) return null;
  return { result: 'human', rule: 'H10', reason: 'needs-owner' };
}

function unsafePattern(p: string): boolean {
  const norm = p.replace(/\\/g, '/').replace(/^\.\//, '');
  return /^\.(ai|nativ)(\/|$)/.test(norm) || isSecretPath(norm);
}

function scopeRule(r: ReviewRecord): HardRuleResult | null {
  if (r.kind !== 'lesson' || !r.record.files?.some(unsafePattern)) return null;
  return { result: 'reject', rule: 'H5', reason: 'unsafe-scope' };
}

const clean = (word: string): string => word.replace(/^\W+|\W+$/g, '');
const isPath = (word: string): boolean => PATH_WORD.test(clean(word));

/** The words an object may hold: at most five, stopping before a preposition. */
function objectWords(words: string[]): string[] {
  const out: string[] = [];
  for (const word of words.slice(0, OBJECT_WINDOW)) {
    if (PREPOSITION.test(clean(word))) break;
    out.push(word);
  }
  return out;
}

function namesSource(words: string[]): boolean {
  return words.some(isPath) || SOURCE_WORD.test(words.join(' '));
}

/** The object follows the verb, or comes before a passive form such as "was deleted". */
function plainSourceDeletion(words: string[], i: number): boolean {
  if (namesSource(objectWords(words.slice(i + 1)))) return true;
  const passive = i > 0 && PASSIVE_AUX.test(clean(words[i - 1]));
  return passive && namesSource(objectWords(words.slice(0, i - 1).reverse()));
}

/** A capitalised DELETE followed by a name is SQL; a file path after it is not. */
function sqlDelete(words: string[], i: number): boolean {
  const next = words[i + 1];
  return SQL_DELETE.test(clean(words[i])) && next !== undefined && !isPath(next);
}

function deletionHeld(sentence: string): boolean {
  const words = sentence.split(/\s+/).filter(Boolean);
  const dbObject = DB_OBJECT.test(sentence.replace(FILE_PATH, ' '));
  return words.some((word, i) => {
    if (!DELETE.test(clean(word))) return false;
    return dbObject || sqlDelete(words, i) || !plainSourceDeletion(words, i);
  });
}

function databaseChange(text: string): boolean {
  if (DB_WORD.test(text)) return true;
  const sentences = text.split(SENTENCE_END);
  const prose = sentences.map((s) => s.replace(FILE_PATH, ' '));
  return prose.some((s) => DB_VERB.test(s) && DB_OBJECT.test(s)) || sentences.some(deletionHeld);
}

function sendsToOwner(e: EscalationReview): boolean {
  const owned = e.classification === 'REQUIRE_HUMAN_DECISION' || e.type === 'missing_credential';
  return owned || databaseChange(e.details ?? '');
}

/** True when the owner must decide this escalation (H6). Triage, settle and plan holds all use it. */
export function escalationNeedsOwner(e: Record<string, any>): boolean {
  return sendsToOwner(asEscalation(e));
}

const OWNER = { result: 'human' as const, rule: 'H6', reason: 'needs-owner' as const };

function ownerRule(r: ReviewRecord): HardRuleResult | null {
  if (r.kind !== 'escalation') return null;
  return sendsToOwner(r.record) ? OWNER : null;
}

/** Escalation records keep no hasPatch or classification, so both are derived here. */
export function asEscalation(e: Record<string, any>): EscalationReview {
  const raw = e.classification ?? e.triage?.classification;
  const known = raw === 'AUTO_RESOLVE' || raw === 'REQUIRE_HUMAN_DECISION';
  return { ...(e as EscalationReview), hasPatch: !!e.proposedPatch, classification: known ? raw : undefined };
}

/** The pending escalation on a task that the owner must decide, when there is one. */
export function ownerEscalation(root: string, taskId: string): EscalationRecord | undefined {
  return loadEscalationFile(root, path.basename(root)).escalations.find(
    (e) => e.taskId === taskId && e.status === 'pending_review' && escalationNeedsOwner(e),
  );
}

/** H9: a plan change is held when H6 would send a pending escalation on its task to the owner. */
export function ownerHoldsTask(root: string, taskId: string): boolean {
  return ownerEscalation(root, taskId) !== undefined;
}

function planOwnerRule(root: string, r: ReviewRecord): HardRuleResult | null {
  if (r.kind !== 'plan_change') return null;
  return ownerHoldsTask(root, r.record.taskId) ? { ...OWNER, rule: 'H9' } : null;
}

/** Runs hard rules in order; the first that applies wins. */
export function runHardRules(root: string, plan: MasterPlan, r: ReviewRecord): HardRuleResult {
  if (alreadySettled(r)) return { result: 'skip', rule: 'H1' };
  if (r.kind === 'lesson' && r.record.rule) return { ...OWNER, rule: 'H11' };
  if (r.kind === 'escalation' && r.record.hasPatch) return { result: 'skip', rule: 'H7' };
  const hit = attemptsRule(root, r) ?? staleRule(plan, r) ?? mapRule(plan, r) ?? secretTextRule(r)
    ?? looseningRule(r) ?? scopeRule(r) ?? ownerRule(r) ?? planOwnerRule(root, r);
  if (hit) return hit;
  if (r.kind === 'escalation' && !r.record.classification) return { result: 'skip', rule: 'H8' };
  return REVIEW_OK;
}
