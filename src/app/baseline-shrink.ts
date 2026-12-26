// Shrinks the rule baseline for a task's files in the main checkout and says what it removed.
import type { MasterPlanTask } from '../modules/state/index.js';
import { loadPlan } from '../modules/state/index.js';
import { planStore } from '../modules/plan/index.js';
import { shrinkBaseline } from '../modules/guards/index.js';
import { findTask } from './task-shared.js';

function printFailure(error: unknown): void {
  const message = (error as Error).message.split('\n')[0];
  console.error(`Rule baseline: not updated (${message})`);
}

function summary(removed: { rule: string }[]): string {
  const rules = [...new Set(removed.map((entry) => entry.rule))].sort();
  const count = removed.length;
  return `Rule baseline: ${count} ${count === 1 ? 'entry' : 'entries'} fixed and removed (${rules.join(', ')})`;
}

/** Shrinks the baseline for one task's files; prints one line when it removed something. */
export async function shrinkTaskBaseline(root: string, task: MasterPlanTask): Promise<void> {
  // Without files the check would cover the whole project, which is not this task's change.
  if (!task.targetFiles?.length) return;
  try {
    const removed = await shrinkBaseline(root, task.targetFiles, task.id);
    if (removed.length) console.error(summary(removed));
  } catch (error) {
    printFailure(error);
  }
}

/** After a worktree merge, shrinks the baseline for the merged task's files in the main checkout. */
export async function shrinkMergedTask(root: string, taskId: string): Promise<void> {
  try {
    const plan = loadPlan(planStore.planStorePath(root), { silent: true });
    const hit = plan ? findTask(plan, taskId) : undefined;
    if (hit) await shrinkTaskBaseline(root, hit.task);
  } catch (error) {
    printFailure(error);
  }
}
