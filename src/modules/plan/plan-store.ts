// The one writer of the master plan: every change runs as a named operation under the plan lock.
import fs from 'node:fs';
import path from 'node:path';
import { checkFeatureMap, loosensFeatureMap } from '../../core/acceptance-map/features.js';
import { settleMilestone, isSettled } from '../../core/plan-status.js';
import {
  resolveState, savePlan, statePath, withPlanLock, withPlanLockSync,
} from '../state/index.js';
import type {
  FeatureMap,
  MasterPlan,
  MasterPlanMilestone,
  MasterPlanTask,
  MilestoneArchiveInfo,
} from '../state/index.js';

export type PlanStoreResult<T> = { ok: true; value: T } | { ok: false; reason: string };

const READ_ATTEMPTS = 10;

export interface TaskHit {
  task: MasterPlanTask;
  milestone: MasterPlanMilestone;
}

export function planStorePath(root: string): string {
  return statePath(resolveState(root), 'plan');
}

/** Seeds the plan file from text; keeps an existing plan unless overwrite. True when written. */
export function seedPlan(root: string, content: string, opts: { overwrite?: boolean } = {}): boolean {
  const file = planStorePath(root);
  if (fs.existsSync(file) && !opts.overwrite) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  return true;
}

// Reads the plan without the lock; null when it is missing or unreadable after retries.
export function readPlan(root: string): MasterPlan | null {
  const file = planStorePath(root);
  if (!fs.existsSync(file)) return null;
  for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
    try {
      // A leading byte-order mark is common from Windows editors.
      return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as MasterPlan;
    } catch {
      // Brief pause so a concurrent atomic rename can finish.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  return null;
}

export function findTask(plan: MasterPlan, taskId: string): TaskHit | null {
  for (const milestone of plan.milestones) {
    const task = milestone.tasks.find((t) => t.id === taskId);
    if (task) return { task, milestone };
  }
  return null;
}

type Step<T> = (plan: MasterPlan) => PlanStoreResult<T>;

const fail = <T>(reason: string): PlanStoreResult<T> => ({ ok: false, reason });
const done = <T>(value: T): PlanStoreResult<T> => ({ ok: true, value });

// Runs one step under the lock; a refused step writes nothing.
async function run<T>(root: string, step: Step<T>): Promise<PlanStoreResult<T>> {
  const out = await withPlanLock(planStorePath(root), (plan, ctx) => {
    const result = step(plan);
    if (!result.ok) ctx.abort();
    return result;
  });
  return out ?? fail('The plan cannot be read.');
}

function onTask<T>(taskId: string, fn: (hit: TaskHit, plan: MasterPlan) => PlanStoreResult<T>): Step<T> {
  return (plan) => {
    const hit = findTask(plan, taskId);
    if (!hit) return fail(`Task [${taskId}] not found in the plan.`);
    if (hit.task.status === 'dropped') return fail(`Task [${taskId}] was dropped.`);
    return fn(hit, plan);
  };
}

export function addTask(root: string, milestoneId: string, task: MasterPlanTask) {
  return run(root, (plan) => {
    const milestone = plan.milestones.find((m) => m.id === milestoneId);
    if (!milestone) return fail(`Milestone [${milestoneId}] not found in the plan.`);
    if (findTask(plan, task.id)) return fail(`Task [${task.id}] already exists.`);
    milestone.tasks.push(task);
    return done(task);
  });
}

// Same claim rules as task start: a resume without an agent keeps the old claimant.
export function claim(root: string, taskId: string, agent?: string) {
  return run(root, onTask(taskId, ({ task, milestone }, plan) => {
    const resumed = task.status === 'in_progress';
    task.status = 'in_progress';
    task.claimedAt = new Date().toISOString();
    if (agent) task.claimedBy = agent;
    else if (!resumed) delete task.claimedBy;
    if (milestone.status === 'pending') milestone.status = 'in_progress';
    if (plan.overallStatus === 'pending') plan.overallStatus = 'in_progress';
    plan.activeMilestoneId = milestone.id;
    return done(task);
  }));
}

// Notes are kept unless new ones are given; a fully settled milestone advances the plan.
export function complete(root: string, taskId: string, notes?: string) {
  return run(root, onTask(taskId, ({ task, milestone }, plan) => {
    task.status = 'completed';
    task.completedAt = new Date().toISOString();
    delete task.claimedBy;
    delete task.claimedAt;
    delete task.pendingQuestion;
    if (notes) task.notes = notes;
    const settled = milestone.tasks.every(isSettled);
    const next = settled ? settleMilestone(plan, milestone).next : undefined;
    return done({ task, milestoneSettled: settled, next });
  }));
}

export function block(root: string, taskId: string, reason: string) {
  return run(root, onTask(taskId, ({ task }) => {
    task.status = 'blocked';
    task.notes = reason.trim();
    delete task.claimedBy;
    delete task.claimedAt;
    return done(task);
  }));
}

// Returns an abandoned claim to pending.
export function release(root: string, taskId: string) {
  return run(root, onTask(taskId, ({ task }) => {
    if (task.status !== 'in_progress') return fail(`Task [${taskId}] is not in_progress.`);
    task.status = 'pending';
    delete task.claimedBy;
    delete task.claimedAt;
    return done(task);
  }));
}

// A general edit; the callback returns a refusal reason, or null to write.
export function edit(root: string, fn: (plan: MasterPlan) => string | null) {
  return run(root, (plan) => {
    const refusal = fn(plan);
    return refusal ? fail<null>(refusal) : done(null);
  });
}

// The only writer of plan.featureMap; returns what the new map loosens, or refuses with every problem.
export function setFeatureMap(root: string, map: FeatureMap, by: string) {
  return run(root, (plan) => {
    const problems = checkFeatureMap(map);
    if (problems.length) {
      return fail<string[]>(problems.map((p) => `${p.path}: ${p.message}`).join('\n'));
    }
    const loosened = loosensFeatureMap(plan.featureMap, map);
    plan.featureMap = { ...map, approvedAt: new Date().toISOString(), approvedBy: by };
    return done(loosened);
  });
}

// Moves a milestone's tasks out of the plan, leaving its archive record.
export function archive(root: string, milestoneId: string, info: MilestoneArchiveInfo) {
  return run(root, (plan) => {
    const milestone = plan.milestones.find((m) => m.id === milestoneId);
    if (!milestone) return fail(`Milestone [${milestoneId}] not found in the plan.`);
    if (milestone.archived) return fail(`Milestone [${milestoneId}] is already archived.`);
    milestone.archived = info;
    milestone.tasks = [];
    return done(milestone);
  });
}

// Synchronous edit; null when the plan cannot be read. The callback aborts to write nothing.
export function editSync<T>(
  root: string,
  fn: (plan: MasterPlan, ctx: { abort(): void }) => T,
): T | null {
  return withPlanLockSync(planStorePath(root), fn);
}

// Writes a whole plan for a caller that already holds the plan lock (archive and restore).
export function saveHeld(root: string, plan: MasterPlan): boolean {
  return savePlan(planStorePath(root), plan);
}

// Synchronous, like the review undo: revert returns a refusal reason, or null to write.
export function undo(root: string, revert: (plan: MasterPlan) => string | null): string | null {
  const file = planStorePath(root);
  const out = withPlanLockSync(file, (plan, ctx) => {
    const refusal = revert(plan);
    if (refusal) ctx.abort();
    return refusal;
  });
  return out === null && !fs.existsSync(file) ? 'The plan cannot be read.' : out;
}
