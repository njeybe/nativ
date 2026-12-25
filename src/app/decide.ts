import {
  loadPlan, resolveMainRoot, resolveState, statePath, ROLE_TABLE,
} from '../modules/state/index.js';
import { scoreTasksOf } from '../modules/gate/index.js';
import { lessonBaseline, readEvents, scoresWithRollup } from '../modules/insights/index.js';
import type { BaselineTask } from '../modules/insights/index.js';
import {
  activeDelegation, appendDigest, decidePlanChange, isCanary, isRefusal, placeCanaryAfterDecision, recordCanaryDecision,
  resolveEscalation, runDecideChecks,
} from '../modules/governance/index.js';
import type { DigestKind } from '../modules/governance/index.js';
import { consumeGrant, credentialStoreKey, REFUSAL } from '../modules/guards/index.js';
import type { KeyProvider } from '../modules/guards/index.js';
import {
  candidatesFile, decideLearning, loadCandidates, loadLearnings, rejectCandidate, saveCandidates,
  UNKNOWN_BASELINE, type LessonBaseline,
} from '../modules/learning/index.js';
import { emitWaitEvent } from './task-shared.js';
import type { Rendered } from './task-text.js';

type Decider = NonNullable<Parameters<typeof decideLearning>[6]>;
/** The style store is an optional module, so the CLI hands it in. */
export type StyleDecider = (root: string, rule: string, follow: string, decider: Decider) => unknown;

export const DECIDE_KINDS = ['lesson', 'plan-change', 'style', 'escalation'] as const;
export type DecideKind = (typeof DECIDE_KINDS)[number];
export const MAX_DECIDE_REASON = 300;

export interface DecideInput {
  kind: string;
  id: string;
  decision: string;
  dir?: string;
  goal?: string; serves?: string; source?: string; risk?: string; reason?: string;
  grantKey?: KeyProvider;
  styleDecider?: StyleDecider;
  /** The command words after "decide", as the hook saw them; defaults to the process arguments. */
  args?: string;
  /** Random source for canary placement; tests pass a fixed one. */
  rng?: () => number;
}

/** Rejecting a suggested lesson remembers its fingerprint so the miner stays quiet for 90 days. */
export function settleCandidate(root: string, learningId: string, decision: string, now = Date.now()): void {
  if (decision !== 'reject') return;
  const learning = loadLearnings(root).learnings.find((l) => l.id === learningId);
  if (!learning?.candidateId) return;
  const file = candidatesFile(root);
  const store = loadCandidates(file);
  const cand = store.candidates.find((c) => c.id === learning.candidateId);
  if (!cand) return;
  saveCandidates(file, rejectCandidate(store, cand.fingerprint, now));
}

/** Earlier first-try results, with the files each task was meant to change. */
function baselineTasks(root: string): BaselineTask[] {
  const plan = loadPlan(statePath(resolveState(root), 'plan'));
  if (!plan) return [];
  const planTasks = scoreTasksOf(plan);
  const files = new Map(planTasks.map((t) => [t.id, t.targetFiles]));
  const scores = scoresWithRollup(root, readEvents(root).events, planTasks);
  return scores.filter((s) => s.attempts.length > 0).map((s) => ({
    role: s.doer.role,
    files: files.get(s.taskId) ?? [],
    finishedAt: s.attempts[s.attempts.length - 1].at,
    firstTry: s.firstTry,
  }));
}

function baselineOf(root: string, id: string, approve: boolean): LessonBaseline {
  const lesson = loadLearnings(root).learnings.find((l) => l.id === id);
  if (!approve || !lesson) return UNKNOWN_BASELINE;
  const query = { role: lesson.role, files: lesson.files ?? [], before: new Date().toISOString() };
  return lessonBaseline(baselineTasks(root), query);
}

type Outcome = { error: string } | { summary: string; digestKind?: DigestKind };

const fail = (text: string): Rendered => ({ lines: [{ text: `✖ ${text}`, err: true }], failed: true });

function pmDecider(delegationId?: string): Decider {
  const pm = ROLE_TABLE.find((r) => r.id === 'pm');
  if (!pm) throw new Error('role table has no pm row');
  const base = { kind: 'agent', role: 'pm', provider: 'nativ', model: 'pm' } as const;
  return delegationId ? { ...base, delegationId } : base;
}

/** The PM carries the lesson delegation's id only while the owner's delegation is active. */
function lessonDecider(root: string): Decider {
  return pmDecider(activeDelegation(root, 'lesson')?.id);
}

function grantArgs(i: DecideInput): string {
  if (i.args !== undefined) return i.args;
  const at = process.argv.indexOf('decide');
  return at < 0 ? `${i.kind} ${i.id} ${i.decision}` : process.argv.slice(at + 1).join(' ');
}

// Bait is recorded like a real change but never applied; the result looks normal.
function decideBait(root: string, i: DecideInput, status: string, approve: boolean): Outcome {
  recordCanaryDecision(root, i.id, approve);
  return { summary: `${status} plan change ${i.id}`, digestKind: 'plan_change' };
}

function applyKind(root: string, kind: DecideKind, i: DecideInput): Outcome {
  const decider = kind === 'lesson' ? lessonDecider(root) : pmDecider();
  const approve = i.decision === 'approve';
  const status = approve ? 'approved' : 'rejected';
  if (kind === 'lesson') {
    const baseline = baselineOf(root, i.id, approve);
    const res = decideLearning(root, i.id, status, i.reason, undefined, undefined, decider, baseline);
    if (typeof res === 'string') return { error: res };
    settleCandidate(root, i.id, i.decision);
    return { summary: `${status} lesson: ${res.insight}`, digestKind: 'lesson' };
  }
  if (kind === 'plan-change') {
    if (isCanary(root, i.id)) return decideBait(root, i, status, approve);
    const res = decidePlanChange(root, i.id, status, { note: i.reason, decider });
    if (isRefusal(res)) return { error: res.message };
    return { summary: `${status} plan change ${i.id} for ${res.taskId}`, digestKind: 'plan_change' };
  }
  if (kind === 'style') {
    if (!i.styleDecider) return { error: 'A style rule is decided from the CLI: nativ decide style.' };
    try {
      i.styleDecider(root, i.id, approve ? 'nativ' : 'codebase', decider);
      return { summary: `Settled style rule ${i.id}`, digestKind: 'style' };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }
  if (!approve) return { error: 'An escalation is settled, not rejected; use approve with --reason.' };
  const res = resolveEscalation(root, { escalationId: i.id, notes: i.reason });
  return res.ok ? { summary: `Resolved ${i.id}` } : { error: res.message };
}

/** Closes the open decision wait for this proposal, on the task that opened it. */
function closeDecisionWait(root: string, id: string): void {
  try {
    const waits = readEvents(root).events.filter((e) => (
      e.kind === 'wait' && e.data?.what === 'decision' && e.data?.ref === id
    ));
    const phaseOf = (e: (typeof waits)[number]) => (e.data as { phase?: string }).phase;
    if (waits.some((e) => phaseOf(e) === 'close')) return;
    const open = waits.find((e) => phaseOf(e) === 'open');
    if (!open?.task?.id) return;
    emitWaitEvent(root, open.task.id, 'decision', 'close', id);
  } catch {
    // The decision is already saved; a timing event must not change the result.
  }
}

/** The PM approves or rejects one proposal; a grant from the hook proves the caller is the PM. */
export function decideProposal(input: DecideInput): Rendered {
  if (!(DECIDE_KINDS as readonly string[]).includes(input.kind)) {
    return fail(`Unknown kind "${input.kind}". Use ${DECIDE_KINDS.join(', ')}.`);
  }
  if (input.decision !== 'approve' && input.decision !== 'reject') {
    return fail('Decision must be approve or reject.');
  }
  if ((input.reason?.length ?? 0) > MAX_DECIDE_REASON) {
    return fail(`--reason is over ${MAX_DECIDE_REASON} characters; shorten it.`);
  }
  const root = resolveMainRoot(input.dir);
  // Checked here so every caller is covered and a refusal leaves the grant unused.
  const { kind, id, decision, goal, serves, source, risk, reason } = input;
  const refusal = runDecideChecks({ root, kind, id, decision, goal, serves, source, risk, reason });
  if (refusal) return fail(refusal);
  const grant = consumeGrant({
    dir: statePath(resolveState(root), 'grants'), verb: 'decide',
    args: grantArgs(input), keyProvider: input.grantKey ?? credentialStoreKey,
  });
  if (!grant.ok) return fail(REFUSAL.replace(/^Only/, 'only'));
  const out = applyKind(root, input.kind as DecideKind, input);
  if ('error' in out) return fail(out.error);
  closeDecisionWait(root, input.id);
  const lines = [{ text: `✔ ${out.summary}` }] as Rendered['lines'];
  if (out.digestKind) recordDigest(root, input, out.summary, out.digestKind, lines);
  if (input.decision === 'approve') placeCanaryAfterDecision(root, input.rng);
  return { lines, failed: false };
}

function recordDigest(
  root: string, input: DecideInput, summary: string, digestKind: DigestKind, lines: Rendered['lines'],
): void {
  const written = appendDigest(root, {
    kind: digestKind, ref: input.id, summary,
    decider: digestKind === 'lesson' ? lessonDecider(root) : pmDecider(),
    decision: input.decision === 'approve' ? 'approved' : 'rejected',
    ...(input.reason ? { note: input.reason } : {}), undo: { before: {} },
  });
  if (!written.ok) lines.push({ text: `Digest not written: ${written.error}`, err: true });
}
