import { settingsWrite } from '../modules/settings/index.js';
import fs from 'node:fs';
import path from 'node:path';
import { withFileLockSync, writeJsonAtomicSync } from './lock-manager.js';
import { matchesTarget } from './path-match.js';
import { parseJsonLoose } from './json-loose.js';
import {
  newEffect, UNKNOWN_BASELINE, type LessonBaseline, type LessonEffect,
} from './lessons/effect.js';
import { HIDDEN, HIDDEN_AND_NEWLINE } from './hidden-chars.js';
export { HIDDEN_AND_NEWLINE, UNKNOWN_BASELINE };
import { SUBAGENT_TYPES } from '../scanner/types.js';
import { resolveState, statePath } from '../modules/state/index.js';
import {
  deciderLabel, deciderVia, personFromBy, proposerFromEnv,
  type DecidedVia, type Decider, type Proposer, type ReviewState,
} from './decider.js';

/** nativ · Project learnings in the learnings state file. Agents propose; only a human approves. */

export const LEARNING_STATUSES = ['proposed', 'approved', 'rejected', 'expired', 'retired'] as const;
export type LearningStatus = (typeof LEARNING_STATUSES)[number];
export type LearningDecision = Exclude<LearningStatus, 'proposed'>;

export interface LearnedRule {
  key: string;
  rule: { id: string; mode: string; files: string[]; except: string[] };
  examples: { pass: Record<string, string>; fail: Record<string, string> };
}

export interface Learning {
  rule?: LearnedRule;
  id: string;
  status: LearningStatus;
  insight: string;
  details?: string;
  /** Applies to this role only; absent means every role. */
  role?: string;
  /** Applies when a task targets a matching file (exact, `dir/` or glob); absent means any file. */
  files?: string[];
  taskId?: string;
  proposedBy?: string;
  createdAt: string;
  decidedAt?: string;
  /** The person who approved or rejected it, from git; absent when git has no name. */
  decidedBy?: string;
  decisionNote?: string;
  proposer?: Proposer;
  decider?: Decider;
  decidedVia?: DecidedVia;
  review?: ReviewState;
  /** 'suggested' when drafted from a lesson candidate. */
  source?: 'suggested';
  candidateId?: string;
  evidence?: Array<{ taskId: string; eventId: string }>;
  /** Delivery record, stamped when the lesson is approved. */
  effect?: LessonEffect;
}

export interface LearningsFile {
  version: '1.0.0';
  updatedAt: string;
  learnings: Learning[];
}

/** The most lessons one task carries, so a long list never crowds out the contracts. */
export const MAX_TASK_LEARNINGS = 5;
const MAX_INSIGHT = 300;
const MAX_DETAILS = 500;
const MAX_FILES = 10;
const MAX_FILE_PATTERN = 200;
const MAX_PENDING = 100;

export function learningsPath(root: string): string {
  return statePath(resolveState(root), 'learnings');
}

function isLearning(l: unknown): l is Learning {
  if (!l || typeof l !== 'object') return false;
  const item = l as Learning;
  if (typeof item.id !== 'string' || typeof item.insight !== 'string') return false;
  if (!(LEARNING_STATUSES as readonly string[]).includes(item.status)) return false;
  if (item.files !== undefined && !(Array.isArray(item.files) && item.files.every((f) => typeof f === 'string'))) {
    return false;
  }
  return item.role === undefined || item.role === null || typeof item.role === 'string';
}

/** The file as stored. Malformed hand-edited records stay in `records`, so a write never deletes them. */
interface RawFile {
  doc: Record<string, unknown>;
  records: unknown[];
  corrupt: boolean;
}

function readRaw(root: string): RawFile {
  const fresh = (): RawFile => ({ doc: { version: '1.0.0' }, records: [], corrupt: false });
  let raw: string;
  try {
    raw = fs.readFileSync(learningsPath(root), 'utf8');
  } catch {
    return fresh();
  }
  if (!raw.trim()) return fresh();
  try {
    const doc = parseJsonLoose<Record<string, unknown>>(raw);
    if (!doc || typeof doc !== 'object' || !Array.isArray(doc.learnings)) return { ...fresh(), corrupt: true };
    return { doc, records: doc.learnings as unknown[], corrupt: false };
  } catch {
    return { ...fresh(), corrupt: true };
  }
}

export function loadLearnings(root: string): LearningsFile & { unreadable: boolean } {
  const { doc, records, corrupt } = readRaw(root);
  return {
    version: '1.0.0',
    updatedAt: String(doc.updatedAt ?? ''),
    learnings: records.filter(isLearning),
    unreadable: corrupt,
  };
}

function mutateLearnings<T>(
  root: string,
  mutate: (records: unknown[]) => T,
  shouldWrite: (result: T) => boolean = () => true,
): T {
  const file = learningsPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return withFileLockSync(file, () => {
    const { doc, records, corrupt } = readRaw(root);
    if (corrupt) {
      const rel = path.relative(root, file);
      throw new Error(`${rel} cannot be read, so nothing was changed. Fix or move it, then retry.`);
    }
    const result = mutate(records);
    if (shouldWrite(result)) {
      writeJsonAtomicSync(file, { ...doc, version: '1.0.0', updatedAt: new Date().toISOString(), learnings: records });
    }
    return result;
  });
}

/** Ids already used by any record, valid or not, so a new lesson never takes an old one's id. */
function nextId(records: unknown[]): string {
  const max = records.reduce<number>((m, r) => {
    const id = r && typeof r === 'object' ? (r as { id?: unknown }).id : undefined;
    return Math.max(m, Number(typeof id === 'string' ? /^learn-(\d+)$/.exec(id)?.[1] ?? 0 : 0));
  }, 0);
  return `learn-${String(max + 1).padStart(2, '0')}`;
}


function clean(text: string | undefined, max: number, keepNewlines = false): string | undefined {
  const t = text?.replace(keepNewlines ? HIDDEN : HIDDEN_AND_NEWLINE, keepNewlines ? '' : ' ').trim();
  if (!t) return undefined;
  return t.length > max ? t.slice(0, max) : t;
}

/** Maps role aliases (`backend-agent`, `qa`) to the role names tasks use, or null when unknown. */
export function canonicalRole(role: string | null | undefined): string | null {
  const r = (role ?? '').trim().toLowerCase();
  if (!r) return null;
  const known = SUBAGENT_TYPES as readonly string[];
  const candidates = [r, r.replace(/-agent$/, ''), r === 'qa' || r === 'qa-agent' ? 'qa-tester' : '', `${r}-agent`];
  const hit = candidates.find((c) => c && known.includes(c));
  return hit ? hit.replace(/^(backend|frontend|database)-agent$/, '$1').replace(/^qa-agent$/, 'qa-tester') : null;
}

/** A lesson's role in canonical form, also for records saved before roles were normalised. */
const roleOf = (l: Learning): string | null => (l.role ? canonicalRole(l.role) ?? l.role.toLowerCase() : null);

function normalizePattern(p: string): string {
  return p.trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

function cleanFiles(files: string[] | undefined): string[] {
  const out: string[] = [];
  for (const f of files ?? []) {
    const p = normalizePattern(f);
    if (!p) continue;
    if (p.length > MAX_FILE_PATTERN) {
      throw new Error(`File pattern is longer than ${MAX_FILE_PATTERN} characters: ${p.slice(0, 40)}...`);
    }
    if (p.startsWith('/') || /^[A-Za-z]:/.test(p) || /(^|\/)\.\.(\/|$)/.test(p)) {
      throw new Error(`File patterns must be relative to the project: ${p}`);
    }
    out.push(p);
  }
  if (out.length > MAX_FILES) throw new Error(`A lesson can name at most ${MAX_FILES} file patterns.`);
  return out;
}

export interface ProposeInput {
  insight: string;
  details?: string;
  role?: string;
  files?: string[];
  taskId?: string;
  proposedBy?: string;
  source?: 'suggested';
  candidateId?: string;
  evidence?: Array<{ taskId: string; eventId: string }>;
}

export function proposeLearning(root: string, input: ProposeInput): Learning {
  return storeLearning(root, input);
}

export function proposeRuleLearning(root: string, input: ProposeInput & { rule: LearnedRule }): Learning {
  return storeLearning(root, input, input.rule);
}

function mergeEvidence(item: Learning, input: ProposeInput): void {
  const evidence = new Map<string, { taskId: string; eventId: string }>();
  const added = input.evidence ?? (input.taskId ? [{ taskId: input.taskId, eventId: '' }] : []);
  for (const entry of [...(item.evidence ?? []), ...added]) {
    evidence.set(JSON.stringify([entry.taskId, entry.eventId]), entry);
  }
  item.evidence = [...evidence.values()].slice(-10);
}

function storeLearning(root: string, input: ProposeInput, rule?: LearnedRule): Learning {
  const insight = clean(input.insight, MAX_INSIGHT);
  if (!insight) throw new Error('A learning needs a one-line insight.');
  const details = clean(input.details, MAX_DETAILS, true);
  const role = input.role?.trim() ? canonicalRole(input.role) : undefined;
  if (role === null) throw new Error(`Unknown role "${input.role}". Use one of: ${SUBAGENT_TYPES.join(', ')}.`);
  const files = cleanFiles(input.files);
  const taskId = clean(input.taskId, 64);
  const proposedBy = clean(input.proposedBy, 64);
  const proposer = proposerFromEnv();
  return mutateLearnings(root, (records) => {
    if (rule) {
      const items = records.filter(isLearning);
      const prior = items.reverse().find((item) => item.rule?.key === rule.key);
      if (prior && (prior.status === 'approved' || prior.status === 'proposed')) {
        mergeEvidence(prior, input);
        return prior;
      }
      if (prior?.status === 'rejected' && prior.decidedAt &&
          Date.now() - Date.parse(prior.decidedAt) < 90 * 86400000) {
        throw new Error('rejected on ' + prior.decidedAt.slice(0, 10) + '; it can be proposed again after 90 days');
      }
      if (items.some((item) => item.rule?.rule.id === rule.rule.id)) {
        throw new Error(rule.rule.id + ' is already proposed. Try again with a free id.');
      }
    }
    const pending = records.filter((r) => isLearning(r) && r.status === 'proposed').length;
    if (pending >= MAX_PENDING) {
      throw new Error(`${pending} lessons already wait for approval. Approve or reject some before proposing more.`);
    }
    const item: Learning = {
      id: nextId(records),
      status: 'proposed',
      insight,
      ...(details ? { details } : {}),
      ...(role ? { role } : {}),
      ...(files.length ? { files } : {}),
      ...(taskId ? { taskId } : {}),
      ...(proposedBy ? { proposedBy } : {}),
      ...(proposer ? { proposer } : {}),
      ...(input.source ? { source: input.source } : {}),
      ...(input.candidateId ? { candidateId: input.candidateId } : {}),
      ...(input.evidence ? { evidence: input.evidence } : {}),
      createdAt: new Date().toISOString(),
    };
    if (rule) {
      item.rule = rule;
      mergeEvidence(item, input);
    }
    records.push(item);
    return item;
  });
}

// An unreadable reviewer reply is no verdict, so only a re-review may settle these holds.
const RETRY_HOLDS = new Set<string>(['unclear-answer', 'reviewer-failed']);

function heldForOwner(review: ReviewState | undefined, decider: Decider): boolean {
  if (!review?.held) return false;
  const reReview = decider.kind === 'agent' && Boolean(decider.reviewId);
  return !(reReview && RETRY_HOLDS.has(review.reason));
}

/** What a worker receives from a lesson; a decision applies only if this is what the human saw. */
export function lessonContent(l: Pick<Learning, 'insight' | 'details' | 'role' | 'files' | 'rule'>): string {
  return JSON.stringify([l.insight, l.details ?? '', l.role ?? '', l.files ?? [], ...(l.rule ? [l.rule] : [])]);
}

/**
 * Approves or rejects a lesson. Pass `seen` (from lessonContent) to refuse when the lesson changed
 * after the human looked at it. `by` names the decider; without it any old name is dropped.
 * Returns an error message, or the updated lesson. Approvals must pass a baseline.
 */
export function decideLearning(
  root: string,
  id: string,
  decision: LearningDecision,
  note: string | undefined,
  seen: string | undefined,
  by: string | undefined,
  decider: Decider | undefined,
  baseline: LessonBaseline,
): Learning | string;
/** Rejecting, expiring and retiring store no baseline. */
export function decideLearning(
  root: string,
  id: string,
  decision: Exclude<LearningDecision, 'approved'>,
  note?: string,
  seen?: string,
  by?: string,
  decider?: Decider,
): Learning | string;
export function decideLearning(
  root: string,
  id: string,
  decision: LearningDecision,
  note?: string,
  seen?: string,
  by?: string,
  decider?: Decider,
  baseline: LessonBaseline = UNKNOWN_BASELINE,
): Learning | string {
  return mutateLearnings(root, (records) => {
    const item = records.find((r): r is Learning => isLearning(r) && r.id === id);
    if (!item) return `No learning ${id}.`;
    if (seen !== undefined && lessonContent(item) !== seen) {
      return `${id} changed while you were reviewing it. Nothing was decided; run the command again.`;
    }
    if (item.status === decision) return `${id} is already ${decision}.`;
    const who = decider ?? personFromBy(clean(by, 64));
    if (item.rule && decision === 'approved') {
      if (who?.kind !== 'person' || who.via !== 'cli') {
        return id + ' adds a check the gate enforces, so only the owner approves it, in a terminal.';
      }
      const refusal = settingsWrite.addProjectRule(root, item.rule.rule);
      if (refusal) return refusal;
    }
    const delegated = who?.kind === 'agent' && Boolean(who.delegationId);
    const barred = who && who.kind !== 'person' && !delegated && heldForOwner(item.review, who);
    if (barred) return `${id} is held for the owner.`;
    item.status = decision;
    item.decidedAt = new Date().toISOString();
    if (!item.rule && decision === 'approved') item.effect = newEffect(baseline, item.decidedAt);
    delete item.decider;
    delete item.decidedVia;
    delete item.decidedBy;
    if (who) {
      item.decider = who;
      item.decidedVia = deciderVia(who);
      item.decidedBy = deciderLabel(who);
    }
    const cleanNote = clean(note, MAX_DETAILS);
    if (cleanNote) item.decisionNote = cleanNote;
    else delete item.decisionNote;
    return item;
  });
}

export function listLearnings(root: string, filter: { status?: LearningStatus; role?: string } = {}): Learning[] {
  const role = filter.role ? canonicalRole(filter.role) ?? filter.role.toLowerCase() : undefined;
  return loadLearnings(root).learnings.filter(
    (l) => (!filter.status || l.status === filter.status) && (!role || roleOf(l) === role),
  );
}

/** An approved lesson stored before its baseline size was recorded, so its baseline is unjudged. */
export function lacksBaselineTasks(l: Learning): boolean {
  return l.status === 'approved' && l.effect !== undefined && l.effect.baselineTasks === undefined;
}

/**
 * Fills in the baseline of approved lessons that lack one, once. Returns how many changed; a run
 * that changes none leaves the file untouched.
 */
export function recalculateBaselines(root: string, measure: (lesson: Learning) => LessonBaseline): number {
  return mutateLearnings(
    root,
    (records) => {
      let count = 0;
      for (const item of records.filter(isLearning)) {
        if (!item.effect || !lacksBaselineTasks(item)) continue;
        const baseline = measure(item);
        item.effect.firstTryBaseline = baseline.rate;
        item.effect.baselineTasks = baseline.tasks;
        item.effect.recalculated = true;
        count += 1;
      }
      return count;
    },
    (count) => count > 0,
  );
}

const globBase = (p: string): string => p.split(/[*?[{]/)[0];

/** True when a task target and a lesson pattern overlap, whichever of them is the wider one. */
export function overlaps(target: string, pattern: string): boolean {
  const t = normalizePattern(target);
  if (matchesTarget(t, pattern) || matchesTarget(pattern, t)) return true;
  const [tb, pb] = [globBase(t).toLowerCase(), globBase(pattern).toLowerCase()];
  const targetIsWide = t.endsWith('/') || t.length !== tb.length;
  const patternIsWide = pattern.endsWith('/') || pattern.length !== pb.length;
  return (targetIsWide && tb !== '' && pattern.toLowerCase().startsWith(tb))
    || (patternIsWide && pb !== '' && t.toLowerCase().startsWith(pb));
}

/**
 * Approved lessons for one task: those scoped to its files first, then to its role, then
 * project-wide ones, newest first within each, capped at MAX_TASK_LEARNINGS.
 */
export function learningsForTask(
  root: string,
  task: { assignedSubagent?: string; targetFiles?: string[] },
): Learning[] {
  const role = canonicalRole(task.assignedSubagent);
  const targets = Array.isArray(task.targetFiles) ? task.targetFiles.filter((t) => typeof t === 'string') : [];
  const scored: { item: Learning; score: number; order: number }[] = [];
  loadLearnings(root).learnings.forEach((item, order) => {
    if (item.rule || item.status !== 'approved') return;
    const itemRole = roleOf(item);
    if (itemRole && itemRole !== role) return;
    const fileMatch = item.files?.length ? targets.some((t) => item.files!.some((p) => overlaps(t, p))) : null;
    if (fileMatch === false) return;
    scored.push({ item, score: (fileMatch ? 2 : 0) + (itemRole ? 1 : 0), order });
  });
  return scored
    .sort((a, b) => b.score - a.score || b.order - a.order)
    .slice(0, MAX_TASK_LEARNINGS)
    .map((s) => s.item);
}

type Doc = Record<string, any>;

// Missing or unparseable file reads as null; byte-order marks are tolerated by parseJsonLoose.
function readDocLoose(file: string): Doc | null {
  try {
    const doc = parseJsonLoose<Doc>(fs.readFileSync(file, 'utf8'));
    return doc && typeof doc === 'object' ? doc : null;
  } catch {
    return null;
  }
}

/** Puts a review state on one lesson under the lock; the rest of the file stays as stored. */
export function stampLearningReview(root: string, id: string, review: unknown): void {
  const file = learningsPath(root);
  withFileLockSync(file, () => {
    const doc = parseJsonLoose<Doc>(fs.readFileSync(file, 'utf8'));
    const rec = doc?.learnings?.find?.((x: Doc) => x?.id === id);
    if (!rec) return;
    rec.review = review;
    writeJsonAtomicSync(file, doc);
  });
}

/**
 * Review undo of a decided lesson: refuses unless it is still `decision`, then `reset` puts it
 * back. Returns a refusal sentence, or null when written.
 */
export function undoLesson(root: string, id: string, decision: string, reset: (rec: Doc) => void): string | null {
  const file = learningsPath(root);
  return withFileLockSync(file, () => {
    const doc = readDocLoose(file);
    if (!doc || !Array.isArray(doc.learnings)) return `${path.basename(file)} cannot be read, so nothing was changed.`;
    const rec = doc.learnings.find((r: Doc) => r?.id === id);
    if (!rec) return `Lesson ${id} no longer exists.`;
    if (rec.status !== decision) return `${id} is ${rec.status} now, not ${decision}.`;
    reset(rec);
    writeJsonAtomicSync(file, { ...doc, updatedAt: new Date().toISOString() });
    return null;
  });
}

/** Undo of an expiry: the lesson is delivered again. */
export function restoreApproved(rec: Doc): void {
  rec.status = 'approved';
}
