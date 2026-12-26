import type { MasterPlan } from '../../modules/state/index.js';
import type { ScoreTask } from './types.js';

/** Plan tasks in the shape the scorecard fold reads. */
export function scoreTasksOf(plan: MasterPlan): ScoreTask[] {
  const dropped = new Set(plan.milestones.flatMap((m) => m.archived?.droppedTaskIds ?? []));
  return plan.milestones.flatMap((m) => {
    const live = m.tasks.map((t) => ({
      id: t.id,
      milestoneId: m.id,
      targetFiles: t.targetFiles ?? [],
      completed: t.status === 'completed',
      ...(t.fixes?.[0] ? { fixes: t.fixes[0] } : {}),
    }));
    const moved = (m.archived?.taskIds ?? [])
      .filter((id) => !dropped.has(id))
      .map((id) => ({ id, milestoneId: m.id, targetFiles: [], completed: true }));
    return [...live, ...moved];
  });
}
