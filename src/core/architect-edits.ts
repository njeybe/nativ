import { planStore } from '../modules/plan/index.js';
import * as escalationStore from '../modules/governance/escalation-store.js';
import { resolveRole } from '../modules/settings/index.js';
import { humanOnlyRelease } from './attempts.js';
import { editPlanDirect, isRefusal, ownerHeld } from './plan-changes.js';
import { escalationNeedsOwner, ownerEscalation } from './review/hard-rules.js';
import { indexPlan } from './plan-change-checks.js';
import { appendDigest } from './review-digest.js';
import type { Decider } from './decider.js';
import type { EscalationRecord, MasterPlan, MasterPlanTask } from '../scanner/types.js';

/** nativ · Architect escalation resolve, recorded in the digest with undo (agent-approvals.md). */

export interface ResolveEscalationInput {
  escalationId: string;
  notes?: string;
  release?: boolean;
}

export interface ResolveRefusal { ok: false; message: string }
export interface ResolveDone { ok: true; escalation: EscalationRecord; released: boolean }

// Claimed: the architect role is self-declared, so the digest says so.
function roleDecider(root: string, role: 'architect' | 'pm'): Decider {
  const model = resolveRole(root, role).model ?? 'unknown';
  return { kind: 'agent', role, provider: 'cli', model, claimed: true } as Decider;
}

const refuse = (message: string): ResolveRefusal => ({ ok: false, message });

function readPlan(root: string): MasterPlan | null {
  const plan = planStore.readPlan(root);
  return plan && Array.isArray(plan.milestones) ? plan : null;
}

function releaseGuard(root: string, taskId: string, humanOnly = 'only a person may release it'): string | null {
  const plan = readPlan(root);
  const task: MasterPlanTask | undefined = plan ? indexPlan(plan).live.get(taskId) : undefined;
  if (!task) return `No task ${taskId} in the plan.`;
  const held = ownerEscalation(root, taskId);
  if (held) return ownerHeld(taskId, held.id);
  const me = process.env.NATIV_AGENT_ID;
  if (me && task.claimedBy === me) return `${taskId} is claimed by you, so you cannot release it.`;
  if (task.status !== 'blocked') return `${taskId} is ${task.status}, not blocked, so it cannot be released.`;
  if (humanOnlyRelease(root, taskId)) return `${taskId} used its attempts; ${humanOnly}.`;
  return null;
}

function guard(root: string, input: ResolveEscalationInput, rec?: EscalationRecord): string | null {
  if (process.env.NATIV_RUN_ID) return 'A queue runner child is never the architect, so it cannot resolve.';
  if (!input.notes?.trim()) return 'Resolving an escalation needs --notes.';
  if (!rec) return `No escalation ${input.escalationId}.`;
  if (rec.status !== 'pending_review') return `${rec.id} is ${rec.status}, not pending review.`;
  return input.release ? releaseGuard(root, rec.taskId) : null;
}

function taskStatus(root: string, taskId: string): string | undefined {
  const plan = readPlan(root);
  return plan ? indexPlan(plan).live.get(taskId)?.status : undefined;
}

/** Resolves under the escalation lock; returns what undo restores. */
interface Saved { before: object; raw: string }

function markResolved(root: string, input: ResolveEscalationInput): [ResolveDone | ResolveRefusal, Saved] {
  let before: object = {};
  const out = escalationStore.resolveRecord<EscalationRecord>(root, input.escalationId, (found) => {
    const rec = found as EscalationRecord | undefined;
    const blocked = guard(root, input, rec);
    if (blocked || !rec) return { refusal: blocked ?? 'No escalation.' };
    before = {
      status: rec.status, ...(rec.resolutionNotes !== undefined ? { resolutionNotes: rec.resolutionNotes } : {}),
      taskStatus: taskStatus(root, rec.taskId),
    };
    rec.status = 'resolved';
    rec.resolutionNotes = input.notes!.trim();
    rec.resolvedAt = new Date().toISOString();
    return { value: rec };
  });
  if (out.refusal !== undefined) return [refuse(out.refusal), {} as Saved];
  return [{ ok: true, escalation: out.value!, released: false }, { before, raw: out.saved! }];
}

export interface SettleInput { escalationId: string; notes?: string; to?: 'architect'; release?: boolean }

const SETTLE_HUMAN_ONLY = 'only a person or an active delegation may release it';

/** The owner decides these; `nativ triage` accepts them by id, so the refusal names it. */
function ownerRefusal(id: string): string {
  return `${id} is for the owner, so the PM cannot settle it: the owner runs "nativ triage ${id}".`;
}

function settleGuard(root: string, input: SettleInput, rec?: EscalationRecord): string | null {
  if (!input.notes?.trim()) return 'Settling an escalation needs --notes.';
  if (!rec) return `No escalation ${input.escalationId}.`;
  if (rec.status !== 'pending_review') return `${rec.id} is ${rec.status}, not pending review.`;
  if ((rec.stage ?? 'architect') !== 'pm') return `${rec.id} is for the architect, not the PM.`;
  if (rec.type === 'missing_credential') return ownerRefusal(rec.id);
  if (input.to !== 'architect' && escalationNeedsOwner(rec)) return ownerRefusal(rec.id);
  if (input.release && input.to !== 'architect') return releaseGuard(root, rec.taskId, SETTLE_HUMAN_ONLY);
  return null;
}

/** PM stage: settle an escalation the plan covers, or pass it on to the architect. */
export function settleEscalation(root: string, input: SettleInput): ResolveDone | ResolveRefusal {
  let before: object = {};
  const out = escalationStore.resolveRecord<EscalationRecord>(root, input.escalationId, (found) => {
    const rec = found as EscalationRecord | undefined;
    const blocked = settleGuard(root, input, rec);
    if (blocked || !rec) return { refusal: blocked ?? 'No escalation.' };
    if (input.to === 'architect') {
      rec.stage = 'architect';
      return { value: rec };
    }
    before = { status: rec.status, ...(input.release ? { taskStatus: taskStatus(root, rec.taskId) } : {}) };
    rec.status = 'resolved';
    rec.resolutionNotes = input.notes!.trim();
    rec.resolvedAt = new Date().toISOString();
    return { value: rec };
  });
  if (out.refusal !== undefined) return refuse(out.refusal);
  const rec = out.value!;
  if (input.to === 'architect') return { ok: true, escalation: rec, released: false };
  if (input.release) {
    const refused = releaseSettled(root, rec, out.saved!);
    if (refused) return refuse(refused);
  }
  appendDigest(root, {
    kind: 'escalation', ref: rec.id, taskId: rec.taskId, decision: 'applied', decider: roleDecider(root, 'pm'),
    summary: `PM settled ${rec.id}${input.release ? ' and released ' + rec.taskId : ''}: ${rec.resolutionNotes}`,
    undo: { before },
  });
  return { ok: true, escalation: rec, released: input.release === true };
}

/** Returns a refusal message and puts the escalation back when the plan edit fails. */
function releaseSettled(root: string, rec: EscalationRecord, raw: string): string | null {
  const edit = editPlanDirect(root, { taskId: rec.taskId, release: true, reason: rec.resolutionNotes });
  if (!isRefusal(edit)) return null;
  escalationStore.restoreEscalationText(root, raw);
  return `Not settled: the release was refused. ${edit.message}`;
}

export function resolveEscalation(root: string, input: ResolveEscalationInput): ResolveDone | ResolveRefusal {
  const [out, saved] = markResolved(root, input);
  if (!out.ok) return out;
  const rec = out.escalation;
  if (input.release) {
    const note = rec.resolutionNotes;
    const old = readPlan(root) ? indexPlan(readPlan(root)!).live.get(rec.taskId)?.notes : undefined;
    const line = `Resolved ${rec.id}: ${note}`;
    const notes = old?.trim() ? `${old}\n${line}` : line;
    const edit = editPlanDirect(root, { taskId: rec.taskId, release: true, notes, reason: note });
    if (isRefusal(edit)) {
      escalationStore.restoreEscalationText(root, saved.raw);
      return refuse(`Not resolved: the release was refused. ${edit.message}`);
    }
    out.released = true;
  }
  appendDigest(root, {
    kind: 'escalation', ref: rec.id, taskId: rec.taskId, decision: 'applied', decider: roleDecider(root, 'architect'),
    summary: `Architect resolved ${rec.id}${out.released ? ' and released ' + rec.taskId : ''}: ${rec.resolutionNotes}`,
    undo: { before: saved.before },
  });
  return out;
}
