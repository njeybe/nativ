import { baselineReader } from '../../modules/governance/index.js';
import { decideLearning, UNKNOWN_BASELINE } from '../learnings.js';
import { decidePlanChange, isRefusal } from '../plan-changes.js';
import { decideStyleRule, loadCodeStyle } from '../style/style-store.js';
import { appendDigest, type DigestDecision } from '../review-digest.js';
import { appendEvent } from '../activity/event-log.js';
import { EVENT_LOG_VERSION } from '../activity/event-types.js';
import type { Decider } from '../decider.js';
import type { MasterPlan, MasterPlanTask } from '../../scanner/types.js';
import type { ReviewRecord } from './hard-rules.js';
import type { Verdict } from './rubric.js';
import type { ReviewOutcome, ReviewDeps } from './review-run.js';

/** nativ · Applying a verdict and recording it in the digest (design/agent-approvals.md#review-run). */

export type Json = Record<string, any>;
export interface Ctx { root: string; plan: MasterPlan; deps: Required<ReviewDeps>; out: ReviewOutcome[] }

export function refOf(r: ReviewRecord): string {
  return r.kind === 'style' ? r.record.rule : r.record.id;
}

export function taskOf(r: ReviewRecord): string | undefined {
  return r.kind === 'style' ? undefined : r.record.taskId;
}


function laneId(): string {
  return `cli:${process.env.NATIV_AGENT_ID || 'terminal'}`;
}

export function logDecision(
  root: string, r: ReviewRecord, action: 'decide' | 'hold', d: Decider | null, verdict?: string,
): void {
  const taskId = taskOf(r);
  appendEvent(root, {
    v: EVENT_LOG_VERSION, at: new Date().toISOString(), src: 'cli', lane: { id: laneId() },
    ...(taskId ? { task: { id: taskId, via: 'command' as const } } : {}),
    kind: 'decision',
    data: {
      action, kind: r.kind, ref: refOf(r), ...(verdict ? { verdict } : {}),
      deciderKind: d?.kind ?? 'agent',
      ...(d?.kind === 'agent' ? { deciderRole: d.role, model: d.model } : {}),
    },
  });
}


function findTask(plan: MasterPlan, id: string): MasterPlanTask | undefined {
  return plan.milestones.flatMap((m) => m.tasks).find((t) => t.id === id);
}

/** What undo.ts restores for each kind (design/agent-approvals.md#undo). */
function undoBefore(ctx: Ctx, r: ReviewRecord, follow?: string): Json {
  if (r.kind === 'style') return { applied: follow };
  if (r.kind !== 'plan_change') return {};
  const task = findTask(ctx.plan, r.record.taskId);
  if (!task) return {};
  const before: Json = {
    status: task.status, targetFiles: [...task.targetFiles], dependencies: [...task.dependencies],
  };
  if (typeof task.notes === 'string') before.notes = task.notes;
  if (task.retiresTests) before.retiresTests = [...task.retiresTests];
  if (task.skills) before.skills = [...task.skills];
  if (task.acceptanceMap) before.acceptanceMap = structuredClone(task.acceptanceMap);
  return before;
}

function summaryOf(r: ReviewRecord, decision: DigestDecision): string {
  const verb = decision === 'rejected' ? 'Rejected' : 'Approved';
  if (r.kind === 'lesson') return `${verb} lesson: ${r.record.insight}`;
  if (r.kind === 'style') return `Settled style rule ${r.record.rule}`;
  if (r.kind === 'escalation') return `${verb}: ${r.record.summary}`;
  const c = r.record.change;
  const files = c.addTargetFiles?.length ? ` may also change ${c.addTargetFiles.join(', ')}` : '';
  return `${verb}: ${r.record.taskId}${files} (${Object.keys(c).join(', ')})`;
}

/** Applies through the store's decide function; a refusal returns its message. */
function applyDecision(
  ctx: Ctx, r: ReviewRecord, approve: boolean, d: Decider, seen: string, v?: Verdict,
): string | null {
  const note = v?.note;
  if (r.kind === 'lesson') {
    const baseline = approve && !r.record.rule
      ? baselineReader(ctx.root)(r.record, new Date().toISOString())
      : UNKNOWN_BASELINE;
    const decision = approve ? 'approved' : 'rejected';
    const res = decideLearning(ctx.root, r.record.id, decision, note, seen, undefined, d, baseline);
    return typeof res === 'string' ? res : null;
  }
  if (r.kind === 'plan_change') {
    const res = decidePlanChange(ctx.root, r.record.id, approve ? 'approved' : 'rejected', { note, seen, decider: d });
    return isRefusal(res) ? res.message : null;
  }
  if (r.kind !== 'style') return 'Escalations are not decided directly.';
  const live = loadCodeStyle(ctx.root).file?.decisions.find((x) => x.rule === r.record.rule);
  if (live?.status !== 'pending') return `Rule ${r.record.rule} was settled meanwhile.`;
  try {
    decideStyleRule(ctx.root, r.record.rule, v?.follow ?? '', d);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

export function settle(
  ctx: Ctx, r: ReviewRecord, approve: boolean, d: Decider, seen: string, v?: Verdict,
): ReviewOutcome {
  const base = { kind: r.kind, ref: refOf(r) };
  const reason = v?.reason ?? (d.kind === 'rule' ? undefined : 'fits');
  const before = undoBefore(ctx, r, v?.follow);
  const refusal = applyDecision(ctx, r, approve, d, seen, v);
  if (refusal) {
    ctx.deps.log(`${refOf(r)} skipped: ${refusal}`);
    return { ...base, result: 'skipped', reason: refusal };
  }
  const decision: DigestDecision = r.kind === 'style' ? 'applied' : approve ? 'approved' : 'rejected';
  const entry = appendDigest(ctx.root, {
    kind: r.kind, ref: refOf(r), taskId: taskOf(r), summary: summaryOf(r, decision), decision, decider: d,
    ...(reason ? { reason } : {}), ...(v?.note ? { note: v.note } : {}), undo: { before },
  });
  if (!entry.ok) ctx.deps.log(`Digest not written for ${refOf(r)}: ${entry.error}`);
  logDecision(ctx.root, r, 'decide', d, approve ? 'approve' : 'reject');
  const reviewId = d.kind === 'agent' ? d.reviewId : undefined;
  const digestId = entry.ok ? entry.value.id : undefined;
  return { ...base, result: approve ? 'approved' : 'rejected', reason, reviewId, digestId };
}

