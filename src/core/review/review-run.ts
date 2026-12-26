import { resolveState } from '../../modules/state/index.js';
import { settingsWrite } from '../../modules/settings/index.js';
import { planStore } from '../../modules/plan/index.js';
import {
  escalationStore, readExplanation, type ExplanationKind,
} from '../../modules/governance/index.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { withFileLockSync, writeJsonAtomicSync } from '../lock-manager.js';
import { parseJsonLoose } from '../enforcement.js';
import { canonicalRole, listLearnings, stampLearningReview } from '../learnings.js';
import {
  isRefusal, listPlanChanges, planChangesPath, proposePlanChange,
} from '../plan-changes.js';
import { codeStylePath, loadCodeStyle } from '../style/style-store.js';
import { loadEscalationFile } from '../../governor/store.js';
import { completeWithChain } from '../../providers/registry.js';
import { ProviderError, type CompleteRequest, type ProviderRole } from '../../providers/types.js';
import { notifyHuman } from '../notify.js';
import { resolveRole } from '../model-routing.js';
import { loadSettings } from '../settings/load.js';
import { cleanReviewNote, type Decider, type ReviewReason, type ReviewState } from '../decider.js';
import type { MasterPlan } from '../../scanner/types.js';
import { asEscalation, runHardRules, type EscalationReview, type ReviewRecord } from './hard-rules.js';
import { buildPacket } from './packet.js';
import { logDecision, refOf, settle, taskOf, type Ctx, type Json } from './review-apply.js';
import { parseVerdict, SYSTEM_PROMPTS, type ReviewKind, type Verdict } from './rubric.js';
import { loadSubject, subjectKey, writeExplanation } from '../explain/writer.js';

/** nativ · One review run (design/agent-approvals.md#review-run). The decider is never the caller. */

export interface ReviewOutcome {
  kind: ReviewKind;
  ref: string;
  result: 'approved' | 'rejected' | 'held' | 'skipped' | 'failed';
  reason?: string;
  /** Why a rule held the record. */
  note?: string;
  reviewId?: string;
  digestId?: string;
  /** The reviewer role; set on dry runs and model reviews. */
  role?: ReviewerRole;
}

export interface ReviewDeps {
  complete?: (role: ProviderRole, root: string, req: CompleteRequest) => Promise<{
    provider: string; model: string; text: string;
  }>;
  log?: (message: string) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Called when the wait gave up with the lock still held, with the records that still wait. */
  onBusy?: (waiting: { kind: ReviewKind; ref: string }[]) => void;
}

export interface ReviewOptions {
  ids?: string[];
  kind?: ReviewKind;
  max?: number;
  dryRun?: boolean;
  deps?: ReviewDeps;
}

type ReviewerRole = 'architect' | 'verifier';

const LOCK_STALE_MS = 10 * 60 * 1000;
const LOCK_POLL_MS = 2000;
const STOP_CODES = new Set(['NO_CREDENTIALS', 'RATE_LIMITED']);

class StopRun extends Error {}

function lockDir(root: string): string {
  return path.join(resolveState(root).settingsDir, 'review.lock');
}

/** mkdir is atomic, so only one run gets the lock; an old lock left by a crash is taken over. */
function takeLock(root: string): boolean {
  const dir = lockDir(root);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  try {
    fs.mkdirSync(dir);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    const age = Date.now() - fs.statSync(dir).mtimeMs;
    if (age < LOCK_STALE_MS) return false;
    fs.rmSync(dir, { recursive: true, force: true });
    return takeLock(root);
  }
}

function candidates(root: string): { at: string; r: ReviewRecord }[] {
  const out: { at: string; r: ReviewRecord }[] = [];
  for (const l of listLearnings(root, { status: 'proposed' })) {
    out.push({ at: l.createdAt, r: { kind: 'lesson', record: l } });
  }
  for (const c of listPlanChanges(root, { status: 'proposed' })) {
    out.push({ at: c.createdAt, r: { kind: 'plan_change', record: c } });
  }
  for (const d of loadCodeStyle(root).file?.decisions ?? []) {
    if (d.status === 'pending') out.push({ at: '', r: { kind: 'style', record: d } });
  }
  const escalations = loadEscalationFile(root, path.basename(root)).escalations.map(asEscalation);
  for (const e of escalations) {
    if (e.status !== 'pending_review' || e.hasPatch) continue;
    out.push({ at: e.timestamp, r: { kind: 'escalation', record: e } });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/** The decider is never the proposer's own role (design/agent-approvals.md#deciders). */
function reviewerRole(r: ReviewRecord): ReviewerRole {
  if (r.kind === 'style' || r.kind === 'escalation') return 'architect';
  const raw = r.record.proposer?.role ?? r.record.proposedBy;
  // canonicalRole knows only worker roles, so architect and verifier pass through as written.
  const proposer = canonicalRole(raw) ?? raw?.trim().toLowerCase();
  // A PM proposal always goes to the architect (decided D5).
  if (proposer === 'pm') return 'architect';
  if (r.kind === 'lesson') return proposer === 'verifier' ? 'architect' : 'verifier';
  return proposer === 'architect' ? 'verifier' : 'architect';
}

type StoredKind = Exclude<ReviewKind, 'lesson' | 'escalation'>;

const STORES: Record<StoredKind, { file: (root: string) => string; key: string; id: string }> = {
  plan_change: { file: planChangesPath, key: 'changes', id: 'id' },
  style: { file: codeStylePath, key: 'decisions', id: 'rule' },
};

/** Writes the review state on the record; lessons and escalations go through their owners. */
function stampReview(root: string, kind: ReviewKind, ref: string, review: Json): void {
  if (kind === 'lesson') return stampLearningReview(root, ref, review);
  if (kind === 'escalation') {
    // Read first so a missing or broken file throws, as the direct write did.
    parseJsonLoose(fs.readFileSync(escalationStore.escalationPath(root), 'utf8'));
    escalationStore.undoEscalation(root, ref, (rec) => {
      rec.review = review;
      return null;
    });
    return;
  }
  const store = STORES[kind];
  const file = store.file(root);
  withFileLockSync(file, () => {
    const doc = parseJsonLoose<Json>(fs.readFileSync(file, 'utf8'));
    const rec = doc?.[store.key]?.find?.((x: Json) => x?.[store.id] === ref);
    if (!rec) return;
    rec.review = review;
    writeJsonAtomicSync(file, doc);
  });
}

function newReviewId(): string {
  return `rv-${crypto.randomBytes(4).toString('hex')}`;
}

async function hold(
  ctx: Ctx, r: ReviewRecord, reason: ReviewReason, review: Partial<ReviewState>, rawNote?: string,
): Promise<void> {
  const note = cleanReviewNote(rawNote);
  const state = {
    id: review.id ?? newReviewId(), at: new Date().toISOString(), role: review.role ?? 'rule',
    model: review.model ?? 'none', verdict: 'human', reason, held: true, ...(note ? { note } : {}),
  };
  stampReview(ctx.root, r.kind, refOf(r), state);
  logDecision(ctx.root, r, 'hold', null, 'human');
  const summary = `${r.kind} ${refOf(r)} needs the owner: ${reason}`;
  const sent = await notifyHuman(ctx.root, { event: 'human_decision', taskId: taskOf(r) ?? '', summary });
  for (const e of sent.errors) ctx.deps.log(`Notification failed: ${e}`);
  ctx.out.push({
    kind: r.kind, ref: refOf(r), result: 'held', reason, ...(note ? { note } : {}), reviewId: state.id,
  });
  await explainHeld(ctx, r);
}

const EXPLAIN_KIND: Record<ReviewKind, ExplanationKind> = {
  lesson: 'lesson', plan_change: 'plan-change', style: 'style', escalation: 'escalation',
};

/** The owner reads a plain explanation of a held record; a failure to write one never changes the review. */
async function explainHeld(ctx: Ctx, r: ReviewRecord): Promise<void> {
  const ref = refOf(r);
  try {
    const subject = loadSubject(ctx.root, EXPLAIN_KIND[r.kind], ref);
    if (!subject) return;
    const current = readExplanation(ctx.root, subjectKey(subject));
    if (current && current !== 'stale') return;
    const saved = await writeExplanation(ctx.root, subject, { from: 'review', complete: ctx.deps.complete });
    if (!saved.saved) ctx.deps.log(`No plain explanation for ${subject.kind} ${ref}: ${saved.errors[0].message}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    ctx.deps.log(`No plain explanation for ${EXPLAIN_KIND[r.kind]} ${ref}: ${message}`);
  }
}

/** One fresh tool-less provider call; stop codes end the run, other failures hold the record. */
async function callReviewer(ctx: Ctx, r: ReviewRecord, role: ReviewerRole, prompt: string) {
  // Read outside the try: a bad setting throws, it is not a held review.
  const timeoutMs = loadSettings(ctx.root).review.timeoutSeconds * 1000;
  const req: CompleteRequest = {
    system: SYSTEM_PROMPTS[r.kind], prompt, json: true, timeoutMs,
    model: resolveRole(ctx.root, role).model ?? undefined,
  };
  try {
    return await ctx.deps.complete(role, ctx.root, req);
  } catch (err) {
    const code = err instanceof ProviderError ? err.code : 'BAD_RESPONSE';
    const message = err instanceof Error ? err.message : String(err);
    if (STOP_CODES.has(code)) {
      ctx.deps.log(`No reviewer is available right now: ${message}. Nothing was decided.`);
      throw new StopRun(message);
    }
    return null;
  }
}

/** The architect files the change; the verifier reviews it in this run, never the filer. */
type EscalationItem = Extract<ReviewRecord, { kind: 'escalation' }>;

async function fileFromEscalation(ctx: Ctx, r: EscalationItem, v: Verdict, review: Json): Promise<void> {
  const e = r.record;
  const reason = v.note || `Resolves escalation ${e.id}`;
  const filed = proposePlanChange(ctx.root, {
    taskId: e.taskId, ...v.change, reason, fromTask: e.taskId, by: 'architect',
    proposer: { role: 'architect' },
  });
  if (isRefusal(filed)) {
    await hold(ctx, r, 'stale', review);
    return;
  }
  const linked = { ...review, verdict: 'approve', reason: v.reason, planChangeId: filed.id };
  stampReview(ctx.root, 'escalation', e.id, linked);
  ctx.out.push({ kind: 'escalation', ref: e.id, result: 'approved', reason: v.reason, reviewId: review.id });
  const next: ReviewRecord = { kind: 'plan_change', record: filed };
  ctx.plan = planStore.readPlan(ctx.root) ?? ctx.plan;
  await reviewOne(ctx, next, 'verifier');
}

async function reviewOne(ctx: Ctx, r: ReviewRecord, forced?: ReviewerRole): Promise<void> {
  const rule = runHardRules(ctx.root, ctx.plan, r);
  if (rule.result === 'skip') {
    ctx.out.push({ kind: r.kind, ref: refOf(r), result: 'skipped', reason: rule.rule });
    return;
  }
  if (rule.result === 'human') return hold(ctx, r, rule.reason, {}, rule.note);
  const packet = buildPacket(ctx.root, { plan: ctx.plan, escalations: openEscalations(ctx.root) }, r);
  if (rule.result === 'reject') {
    ctx.out.push(settle(ctx, r, false, { kind: 'rule', rule: rule.rule }, packet.seen, undefined));
    return;
  }
  const role = forced ?? reviewerRole(r);
  const answer = await callReviewer(ctx, r, role, packet.text);
  const review = { id: newReviewId(), at: new Date().toISOString(), role, model: answer?.model ?? 'none' };
  if (!answer) return hold(ctx, r, 'reviewer-failed', review);
  const v = parseVerdict(r.kind, answer.text);
  if (!v) return hold(ctx, r, 'unclear-answer', review);
  if (v.verdict === 'human') return hold(ctx, r, v.reason, review);
  if (r.kind === 'escalation') return fileFromEscalation(ctx, r, v, review);
  const d: Decider = { kind: 'agent', role, provider: answer.provider, model: answer.model, reviewId: review.id };
  const outcome = settle(ctx, r, v.verdict === 'approve', d, packet.seen, v);
  const stamp = { ...review, verdict: v.verdict, reason: v.reason };
  if (outcome.result !== 'skipped') stampReview(ctx.root, r.kind, refOf(r), stamp);
  ctx.out.push({ ...outcome, role });
}

function openEscalations(root: string) {
  return loadEscalationFile(root, path.basename(root)).escalations.filter((e) => e.status === 'pending_review');
}

function pick(root: string, opts: ReviewOptions): ReviewRecord[] {
  const all = candidates(root).map((c) => c.r);
  const wanted = all.filter((r) => (!opts.kind || r.kind === opts.kind) && (!opts.ids || opts.ids.includes(refOf(r))));
  return wanted.slice(0, opts.max ?? 10);
}

function realSleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/** Waits out a review already running; a lock older than the stale limit does not make it wait. */
async function waitForLock(root: string, deps: Required<ReviewDeps>): Promise<void> {
  if (!reviewLocked(root, deps.now())) return;
  deps.log('A review is already running. Waiting for it to finish.');
  const giveUp = deps.now() + LOCK_STALE_MS;
  while (reviewLocked(root, deps.now()) && deps.now() < giveUp) await deps.sleep(LOCK_POLL_MS);
}

/** Reviews waiting proposals; the caller chooses which records, never a verdict or a decider. */
export async function runReviews(root: string, opts: ReviewOptions = {}): Promise<ReviewOutcome[]> {
  const deps: Required<ReviewDeps> = {
    complete: completeWithChain, log: () => {}, sleep: realSleep, now: Date.now, onBusy: () => {},
    ...opts.deps,
  };
  const plan = planStore.readPlan(root);
  if (!plan) {
    deps.log('The plan (.ai/master_plan.json) cannot be read. Nothing was reviewed.');
    return [];
  }
  if (opts.dryRun) {
    return pick(root, opts).map((r) => {
      const role = reviewerRole(r);
      deps.log(`${refOf(r)} (${r.kind}): ${role}`);
      return { kind: r.kind, ref: refOf(r), result: 'skipped', reason: 'dry-run', role };
    });
  }
  await waitForLock(root, deps);
  if (!takeLock(root)) {
    deps.log('A review is still running. Nothing was reviewed.');
    deps.onBusy(pick(root, opts).map((r) => ({ kind: r.kind, ref: refOf(r) })));
    return [];
  }
  const records = pick(root, opts);
  const ctx: Ctx = { root, plan, deps, out: [] };
  try {
    for (const r of records) {
      ctx.plan = planStore.readPlan(root) ?? ctx.plan;
      await reviewOne(ctx, r);
    }
  } catch (err) {
    if (!(err instanceof StopRun)) throw err;
  } finally {
    fs.rmSync(lockDir(root), { recursive: true, force: true });
  }
  return ctx.out;
}

/** How long a run waits after a proposal, so a burst of proposals is reviewed in one run. */
export const AUTO_REVIEW_DELAY_MS = 5000;

/** True while a review run holds the lock; a lock older than the stale limit does not count. */
export function reviewLocked(root: string, now = Date.now()): boolean {
  try {
    return now - fs.statSync(lockDir(root)).mtimeMs < LOCK_STALE_MS;
  } catch {
    return false;
  }
}

/** review.auto in the project config: on unless it is false. */
export function autoReviewEnabled(root: string): boolean {
  const review = settingsWrite.readProjectConfig(root)?.review;
  return !(review && typeof review === 'object' && (review as { auto?: unknown }).auto === false);
}

export interface AutoReviewDeps {
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  run?: (root: string) => Promise<unknown>;
}

/**
 * The review a filed proposal starts in the background. It waits so a burst is reviewed in one run, then waits
 * out a review already running instead of skipping, so a proposal filed during that run is still seen.
 */
export async function runAutoReview(root: string, deps: AutoReviewDeps = {}): Promise<void> {
  const sleep = deps.sleep ?? realSleep;
  const now = deps.now ?? Date.now;
  await sleep(AUTO_REVIEW_DELAY_MS);
  const giveUp = now() + LOCK_STALE_MS;
  while (reviewLocked(root, now()) && now() < giveUp) await sleep(LOCK_POLL_MS);
  await (deps.run ?? ((r: string) => runReviews(r)))(root);
}
