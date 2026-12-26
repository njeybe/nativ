import { withPlanLockSync } from './lock-manager.js';
import { resolveRole } from '../modules/settings/index.js';
import { humanOnlyRelease } from './attempts.js';
import { ownerEscalation } from './review/hard-rules.js';
import type { Decider, Proposer } from './decider.js';
import { freeTaskId, indexPlan, openMilestone } from './plan-change-checks.js';
import { resolveTargetPath } from '../modules/state/index.js';
import { appendDigest } from './review-digest.js';
import { recordLedgerSuccess } from './task-ledger.js';
import { closeEscalationsForTask } from '../governor/store.js';
import { isSettled, settleMilestone } from './plan-status.js';
import {
  CHANGE_KINDS, type AcceptanceMap, type ChangeKind, type MasterPlan, type MasterPlanTask,
} from '../scanner/types.js';
import {
  checkPlanChange, clean, isRefusal, MAX_COMMAND, MAX_ID, MAX_NOTES, MAX_PATH, MAX_REASON, mutateChanges, nextId,
  planPath, readPlan, refuse, supersedeOlder,
  unreadablePlan,
  type PlanChange, type PlanChangeBody, type PlanChangeRefusal, type ProposePlanChangeInput,
  type Rewire, type TaskDraft,
} from './plan-changes.js';

/** nativ · Plan edits: building and applying a change body, and the architect direct path. */

export function cleanIds(ids: string[] | undefined): string[] | undefined {
  const out = [...new Set((ids ?? []).map((i) => clean(i, MAX_ID)).filter((i): i is string => !!i))];
  return out.length ? out : undefined;
}

function cleanPaths(paths: string[] | undefined): string[] | undefined {
  const out = cleanPathList(paths);
  return out.length ? out : undefined;
}

function cleanPathList(paths: string[] | undefined): string[] {
  const fixed = (paths ?? []).map((p) => clean(p, MAX_PATH)?.replaceAll('\\', '/'));
  return [...new Set(fixed.filter((p): p is string => !!p))];
}

const isVerifyTimeout = (ms: number) => Number.isInteger(ms) && ms >= 1_000 && ms <= 3_600_000;

/** Paths as the plan keeps them, or the refusal naming the first one outside the project. */
function storedFiles(root: string, files: string[]): string[] | PlanChangeRefusal {
  const out: string[] = [];
  for (const file of files) {
    const target = resolveTargetPath(root, file);
    if (!target.ok) return refuse('CHANGE_REFUSED', target.message);
    out.push(target.path);
  }
  return out;
}

/** The body built from the input, with every file it adds checked against the project. */
export function buildStoredBody(root: string, input: ProposePlanChangeInput): PlanChangeBody | PlanChangeRefusal {
  const body = buildBody(input);
  if (isRefusal(body)) return body;
  const added = body.addTargetFiles && storedFiles(root, body.addTargetFiles);
  if (isRefusal(added)) return added;
  const draftFiles = body.addTask && storedFiles(root, body.addTask.targetFiles);
  if (isRefusal(draftFiles)) return draftFiles;
  return {
    ...body,
    ...(added ? { addTargetFiles: added } : {}),
    ...(body.addTask && draftFiles ? { addTask: { ...body.addTask, targetFiles: draftFiles } } : {}),
  };
}

export function buildBody(input: ProposePlanChangeInput): PlanChangeBody | PlanChangeRefusal {
  const no = (m: string) => refuse('CHANGE_REFUSED', m);
  const add = cleanIds(input.addDependencies);
  const remove = cleanIds(input.removeDependencies);
  const files = cleanPaths(input.addTargetFiles);
  const retires = input.retiresTests ? cleanPathList(input.retiresTests) : undefined;
  const skills = input.skills ? cleanIds(input.skills) ?? [] : undefined;
  const notes = clean(input.notes, MAX_NOTES, true);
  const limit = input.verifyTimeoutMs;
  if (limit !== undefined && !isVerifyTimeout(limit)) {
    return no('The verify timeout must be a whole number of ms from 1000 to 3600000.');
  }
  const kind = input.changeKind;
  if (kind !== undefined && !(CHANGE_KINDS as readonly string[]).includes(kind)) {
    return no(`--change must be one of ${CHANGE_KINDS.join(', ')}.`);
  }
  const command = clean(input.verificationCommand, MAX_COMMAND + 1);
  if (input.verificationCommand !== undefined && !command) return no('The verify command cannot be empty.');
  if (command && command.length > MAX_COMMAND) return no(`The verify command is over ${MAX_COMMAND} characters.`);
  const others = Boolean(add || remove || files || retires || skills || notes !== undefined || limit !== undefined
    || command || kind || input.acceptanceMap || input.release);
  if (input.addTask) {
    if (others || input.drop) return no('--refactor excludes every other change option.');
    return { addTask: input.addTask };
  }
  if (input.drop) {
    if (others) return no('--drop excludes every other change option.');
    const reason = clean(input.drop.reason, MAX_REASON);
    if (!reason) return no('A drop needs a reason.');
    const replacedBy = clean(input.drop.replacedBy, MAX_ID);
    return { drop: { reason, ...(replacedBy ? { replacedBy } : {}) } };
  }
  const body: PlanChangeBody = {
    ...(add ? { addDependencies: add } : {}),
    ...(remove ? { removeDependencies: remove } : {}),
    ...(files ? { addTargetFiles: files } : {}),
    ...(retires ? { retiresTests: retires } : {}),
    ...(skills ? { skills } : {}),
    ...(notes !== undefined ? { notes } : {}),
    ...(limit !== undefined ? { verifyTimeoutMs: limit } : {}),
    ...(command ? { verificationCommand: command } : {}),
    ...(kind ? { changeKind: kind as ChangeKind } : {}),
    ...(input.acceptanceMap ? { acceptanceMap: input.acceptanceMap } : {}),
    ...(input.release ? { release: true as const } : {}),
  };
  return Object.keys(body).length ? body : no('A plan change needs at least one change.');
}

/** True when a crash left the plan changed but the record proposed. */
export function inEffect(task: MasterPlanTask | undefined, r: PlanChange): boolean {
  const c = r.change;
  if (!task || c.addTask) return false;
  if (c.drop) return task.status === 'dropped' && task.drop?.changeId === r.id;
  if (c.release && task.status !== 'pending') return false;
  if (c.notes !== undefined && task.notes !== c.notes) return false;
  if (c.retiresTests && JSON.stringify(task.retiresTests ?? []) !== JSON.stringify(c.retiresTests)) return false;
  if (c.skills && JSON.stringify(task.skills ?? []) !== JSON.stringify(c.skills)) return false;
  if (c.verifyTimeoutMs !== undefined && task.verifyTimeoutMs !== c.verifyTimeoutMs) return false;
  if (c.verificationCommand !== undefined && task.verificationCommand !== c.verificationCommand) return false;
  if (c.changeKind !== undefined && task.changeKind !== c.changeKind) return false;
  if (c.acceptanceMap && JSON.stringify(task.acceptanceMap) !== JSON.stringify(c.acceptanceMap)) return false;
  if (!(c.addTargetFiles ?? []).every((f) => task.targetFiles.includes(f))) return false;
  if (!(c.addDependencies ?? []).every((d) => task.dependencies.includes(d))) return false;
  return !(c.removeDependencies ?? []).some((d) => task.dependencies.includes(d));
}

// An empty list clears the field, so the plan never keeps a stale empty one.
function setRetires(task: MasterPlanTask, list: string[]): void {
  if (list.length) task.retiresTests = list;
  else delete task.retiresTests;
}

function setSkills(task: MasterPlanTask, list: string[]): void {
  if (list.length) task.skills = list;
  else delete task.skills;
}

function unclaim(task: MasterPlanTask): void {
  delete task.claimedBy;
  delete task.claimedAt;
}

/** Adds the draft to the open milestone; the id is the proposed one unless it is taken now. */
function addDraftTask(plan: MasterPlan, r: PlanChange, draft: TaskDraft): void {
  const id = freeTaskId(plan, r.taskId);
  const task = { ...structuredClone(draft), id, status: 'pending' as const };
  if (task.refactor) task.refactor.changeId = r.id;
  openMilestone(plan)!.tasks.push(task);
  r.effects = { rewired: [], addedTaskId: id };
}

export function applyChange(plan: MasterPlan, r: PlanChange, rewired: Rewire[]): void {
  const c = r.change;
  if (c.addTask) {
    addDraftTask(plan, r, c.addTask);
    return;
  }
  const milestone = plan.milestones.find((m) => m.tasks.some((t) => t.id === r.taskId))!;
  const task = milestone.tasks.find((t) => t.id === r.taskId)!;
  const remove = new Set(c.removeDependencies ?? []);
  task.dependencies = [...new Set([...task.dependencies.filter((d) => !remove.has(d)), ...(c.addDependencies ?? [])])];
  task.targetFiles = [...new Set([...task.targetFiles, ...(c.addTargetFiles ?? [])])];
  if (c.notes !== undefined) task.notes = c.notes;
  if (c.retiresTests) setRetires(task, c.retiresTests);
  if (c.skills) setSkills(task, c.skills);
  if (c.verifyTimeoutMs !== undefined) task.verifyTimeoutMs = c.verifyTimeoutMs;
  if (c.verificationCommand !== undefined) task.verificationCommand = c.verificationCommand;
  if (c.changeKind !== undefined) task.changeKind = c.changeKind;
  if (c.acceptanceMap) task.acceptanceMap = c.acceptanceMap;
  if (c.release) {
    task.status = 'pending';
    if (c.notes === undefined) task.notes = `Released by plan change ${r.id}`;
    unclaim(task);
  }
  if (!c.drop) return;
  const at = new Date().toISOString();
  task.status = 'dropped';
  const replacedBy = c.drop.replacedBy;
  task.drop = { reason: c.drop.reason, ...(replacedBy ? { replacedBy } : {}), changeId: r.id, at };
  unclaim(task);
  const byId = new Map(plan.milestones.flatMap((m) => m.tasks.map((t) => [t.id, t] as const)));
  for (const w of rewired) {
    const t = byId.get(w.taskId)!;
    t.dependencies = [...new Set(t.dependencies.map((d) => (d === w.from ? w.to : d)))];
  }
  if (milestone.status !== 'completed' && milestone.tasks.every(isSettled)) settleMilestone(plan, milestone);
}


export interface EditPlanInput {
  taskId: string;
  addDependencies?: string[];
  removeDependencies?: string[];
  setDependencies?: string[];
  addTargetFiles?: string[];
  retiresTests?: string[];
  skills?: string[];
  notes?: string;
  verifyTimeoutMs?: number;
  verificationCommand?: string;
  changeKind?: string;
  acceptanceMap?: AcceptanceMap;
  release?: boolean;
  reason?: string;
}

// Claimed: the architect role is self-declared, so the digest says so.
function architectDecider(root: string): Decider {
  const model = resolveRole(root, 'architect').model ?? 'unknown';
  return { kind: 'agent', role: 'architect', provider: 'cli', model, claimed: true };
}
const ARCHITECT_PARTY: Proposer = { role: 'architect', direct: true };

export const ownerHeld = (id: string, escalationId = '<escalation id>'): string =>
  `${id} has an escalation only the owner can decide: the owner runs "nativ triage ${escalationId}", `
  + 'or approves a plan change with --release.';

function editGuard(root: string, input: EditPlanInput, task?: MasterPlanTask): string | null {
  if (process.env.NATIV_RUN_ID) return 'A queue runner child is never the architect, so it cannot edit the plan.';
  if (!clean(input.reason, MAX_REASON)) return 'A plan edit needs a reason.';
  if (!task) return `No task ${input.taskId} in the plan.`;
  const me = process.env.NATIV_AGENT_ID;
  if (me && task.claimedBy === me) return `${task.id} is claimed by you, so you cannot edit it.`;
  const widens = input.release || (input.addTargetFiles?.length ?? 0) > 0;
  const held = widens ? ownerEscalation(root, task.id) : undefined;
  if (held) return ownerHeld(task.id, held.id);
  if (!input.release) return null;
  if (task.status !== 'blocked') return `${task.id} is ${task.status}, not blocked, so it cannot be released.`;
  if (humanOnlyRelease(root, task.id)) return `${task.id} used its attempts; only a person may release it.`;
  return null;
}

function setDepsBody(input: EditPlanInput, task: MasterPlanTask): EditPlanInput {
  if (!input.setDependencies) return input;
  const want = cleanIds(input.setDependencies) ?? [];
  return {
    ...input,
    addDependencies: want.filter((d) => !task.dependencies.includes(d)),
    removeDependencies: task.dependencies.filter((d) => !want.includes(d)),
  };
}

/** Architect edit: same checks and apply as an approved change, recorded as applied in the digest. */
export function editPlanDirect(root: string, raw: EditPlanInput): PlanChange | PlanChangeRefusal {
  const plan = readPlan(root);
  if (isRefusal(plan)) return plan;
  const taskId = clean(raw.taskId, MAX_ID) ?? '';
  const first = indexPlan(plan).live.get(taskId);
  const guard = editGuard(root, raw, first);
  if (guard) return refuse('CHANGE_REFUSED', guard);
  const change = buildStoredBody(root, { ...setDepsBody(raw, first!), taskId, reason: raw.reason ?? '' });
  if (isRefusal(change)) return change;
  const reason = clean(raw.reason, MAX_REASON)!;
  const decider = architectDecider(root);
  let before: Record<string, unknown> = {};
  const result = mutateChanges<PlanChange | PlanChangeRefusal>(root, (records) => {
    const at = new Date().toISOString();
    const item: PlanChange = {
      id: nextId(records), status: 'applied', taskId, change, reason, proposer: ARCHITECT_PARTY,
      decider, decidedVia: 'cli', decidedBy: 'architect', createdAt: at, decidedAt: at,
    };
    const out = applyEdit(root, item);
    if (isRefusal(out)) return [out, false];
    before = out;
    supersedeOlder(records, item);
    records.push(item);
    return [item, true];
  });
  if (isRefusal(result)) return result;
  if (change.release) recordLedgerSuccess(root, taskId);
  if (change.release) closeEscalationsForTask(root, taskId, `Closed: task released by ${result.id}`);
  appendDigest(root, {
    kind: 'plan_change', ref: result.id, taskId, decision: 'applied', decider,
    summary: `Architect edited ${taskId}: ${reason}`, undo: { before },
  });
  return result;
}

/** Checks and applies under the plan lock; returns what undo restores. */
function applyEdit(root: string, item: PlanChange): Record<string, unknown> | PlanChangeRefusal {
  const out = withPlanLockSync(planPath(root), (plan, ctx) => {
    const task = indexPlan(plan).live.get(item.taskId);
    const verdict = checkPlanChange(plan, item.taskId, item.change);
    if (typeof verdict === 'string' || !task) {
      ctx.abort();
      return refuse('CHANGE_REFUSED', typeof verdict === 'string' ? verdict : `No task ${item.taskId}.`);
    }
    const before = {
      ...(task.notes !== undefined ? { notes: task.notes } : {}),
      ...(task.verifyTimeoutMs !== undefined ? { verifyTimeoutMs: task.verifyTimeoutMs } : {}),
      ...(task.retiresTests ? { retiresTests: [...task.retiresTests] } : {}),
      ...(task.skills ? { skills: [...task.skills] } : {}),
      ...(task.changeKind ? { changeKind: task.changeKind } : {}),
      ...(task.acceptanceMap ? { acceptanceMap: structuredClone(task.acceptanceMap) } : {}),
      verificationCommand: task.verificationCommand,
      targetFiles: [...task.targetFiles],
      dependencies: [...task.dependencies],
    };
    applyChange(plan, item, verdict.rewired);
    return before;
  });
  return out ?? unreadablePlan();
}
