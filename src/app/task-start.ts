// Start use case.
import { resolveMainRoot, resolveGitHead } from '../modules/state/index.js';
import type { MasterPlanTask } from '../modules/state/index.js';
import {
  droppedRefusal, resolveAgentId, startRefusal, findArchivedMilestoneId, archivedTaskMessage, overlappingTasks,
  type TargetOverlap,
} from '../modules/plan/index.js';
import { CircuitBreaker, withArchivedAsDone } from '../modules/gate/index.js';
import { snapshotDirtyFiles } from './task-change-check.js';
import { recordTaskStart } from '../modules/insights/index.js';
import {
  PlanCheck, QueueOwnsLoop, QUEUE_REFUSAL, Refused, refused, findTask, editPlan, startCheckout,
  emitTaskEvent, recordOverride,
} from './task-shared.js';

export interface StartInput { taskId: string; root: string; agent?: string; force?: boolean; skipPlanCheck?: boolean }
export type StartResult = { ok: true; taskId: string; agent?: string; overlaps: TargetOverlap[] } | Refused;

export async function startTask(
  input: StartInput,
  deps: { planCheck: PlanCheck; queueOwnsLoop: QueueOwnsLoop },
): Promise<StartResult> {
  const { taskId, root: targetDir } = input;
  if (!input.force && !process.env.NATIV_RUN_ID && deps.queueOwnsLoop(resolveMainRoot(targetDir))) {
    return refused('queue', QUEUE_REFUSAL);
  }
  const agent = resolveAgentId(input.agent);
  let started: MasterPlanTask | null = null;
  let overlaps: TargetOverlap[] = [];
  let result = null as StartResult | null;

  await editPlan(targetDir, (plan, ctx) => {
    const hit = findTask(plan, taskId);
    if (!hit) {
      ctx.abort();
      const archivedIn = findArchivedMilestoneId(plan, taskId);
      const why = archivedIn
        ? archivedTaskMessage(taskId, archivedIn)
        : `Task [${taskId}] not found in .ai/master_plan.json`;
      result = refused('not_found', why);
      return;
    }
    const { task, milestone } = hit;
    const dropped = droppedRefusal(task);
    if (dropped) {
      ctx.abort();
      result = refused('dropped', dropped);
      return;
    }
    const wouldRefuse = startRefusal(withArchivedAsDone(plan), task, agent);
    if (input.force && wouldRefuse) recordOverride(task, 'start --force', targetDir);
    if (wouldRefuse && !input.force) {
      ctx.abort();
      result = refused('claim', wouldRefuse);
      return;
    }
    const planRefusal = input.skipPlanCheck ? null : deps.planCheck(plan, task, targetDir);
    if (planRefusal) {
      ctx.abort();
      result = refused('plan_check', planRefusal);
      return;
    }
    overlaps = overlappingTasks(plan, task);
    const resumed = task.status === 'in_progress';
    task.status = 'in_progress';
    task.claimedAt = new Date().toISOString();
    if (agent) task.claimedBy = agent;
    else if (!resumed) delete task.claimedBy;
    if (milestone.status === 'pending') milestone.status = 'in_progress';
    if (plan.overallStatus === 'pending') plan.overallStatus = 'in_progress';
    plan.activeMilestoneId = milestone.id;

    // Pin the commit this task starts from so completion can prove the test
    // suites that existed here were not deleted or weakened.
    const baseline = resolveGitHead(startCheckout(targetDir, taskId));
    if (baseline) CircuitBreaker.recordBaseline(targetDir, taskId, baseline);
    started = task;
  });
  if (!started) return result ?? refused('no_plan', 'The plan could not be edited.');
  try {
    await recordTaskStart(targetDir, started);
  } catch {
    // Non-fatal
  }
  await recordStartSnapshot(targetDir, started);
  emitTaskEvent(targetDir, taskId, 'start', agent);
  return { ok: true, taskId, agent, overlaps };
}

/** A target is a file, a folder or a glob; a glob counts by the folder before its first star. */
function isTargetFile(file: string, target: string): boolean {
  const t = target.replace(/\\/g, '/').replace(/\/+$/, '');
  const star = t.indexOf('*');
  if (star >= 0) return file.startsWith(t.slice(0, star));
  return file === t || file.startsWith(`${t}/`);
}

/** Unfinished edits to the task's own targets stay out of a new snapshot, so they still count. */
function withoutOwnWork(
  files: Record<string, string>, atStart: Record<string, string>, targets: string[],
): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [file, hash] of Object.entries(files)) {
    const ownWork = targets.some((t) => isTargetFile(file, t)) && atStart[file] !== hash;
    if (!ownWork) kept[file] = hash;
  }
  return kept;
}

/** Main checkout only: a worktree starts clean, so it needs no snapshot. */
async function recordStartSnapshot(targetDir: string, task: MasterPlanTask): Promise<void> {
  const checkout = startCheckout(targetDir, task.id);
  if (checkout !== targetDir) {
    CircuitBreaker.consumeFreshStart(targetDir, task.id);
    return;
  }
  const files = await snapshotDirtyFiles(targetDir, checkout);
  const fresh = CircuitBreaker.isFreshStart(targetDir, task.id);
  const atStart = CircuitBreaker.getStartSnapshot(targetDir, task.id) ?? {};
  const kept = fresh ? withoutOwnWork(files, atStart, task.targetFiles ?? []) : files;
  CircuitBreaker.recordStartSnapshot(targetDir, task.id, kept);
}
