// Block use case.
import { claimConflict, droppedRefusal, resolveAgentId } from '../modules/plan/index.js';
import { checkOutcomeText, describeOutcomeErrors } from '../modules/governance/index.js';
import { Refused, refused, findTask, editPlan, emitTaskEvent } from './task-shared.js';

export type BlockResult = { ok: true; taskId: string; reason: string } | Refused;

export async function blockTask(
  input: { taskId: string; reason: string; root: string; problem?: string },
): Promise<BlockResult> {
  const { taskId, root } = input;
  if (!input.reason || input.reason.trim().length === 0) {
    return refused('no_reason', 'A reason must be provided via `--reason <text>` when blocking a task.');
  }
  const problemErrors = checkOutcomeText('problem', input.problem);
  if (problemErrors.length) return refused('invalid_outcome', describeOutcomeErrors(problemErrors));
  let result = null as BlockResult | null;
  await editPlan(root, (plan, ctx) => {
    const hit = findTask(plan, taskId);
    if (!hit) {
      ctx.abort();
      result = refused('not_found', `Task [${taskId}] not found in .ai/master_plan.json`);
      return;
    }
    const why = droppedRefusal(hit.task) ?? claimConflict(hit.task, resolveAgentId());
    if (why) {
      ctx.abort();
      result = refused('refused', why);
      return;
    }
    hit.task.status = 'blocked';
    hit.task.notes = input.reason.trim();
    if (input.problem !== undefined) hit.task.outcome = { ...hit.task.outcome, problem: input.problem.trim() };
    delete hit.task.claimedBy;
    delete hit.task.claimedAt;
    result = { ok: true, taskId, reason: hit.task.notes };
  });
  if (result?.ok) emitTaskEvent(root, taskId, 'block');
  return result ?? refused('no_plan', 'The plan could not be edited.');
}
