// Escalate use case: records the blocker for the architect and blocks the task.
import path from 'node:path';
import { ESCALATION_TYPES, PlanSaveError, resolveState, statePath, withPlanLock } from '../modules/state/index.js';
import type { EscalationRecord, EscalationType, StateName } from '../modules/state/index.js';
import { droppedRefusal } from '../modules/plan/index.js';
import { appendEscalation } from '../modules/governance/index.js';
import { Refused, refused, findTask, emitTaskEvent } from './task-shared.js';

export interface EscalateInput {
  taskId: string;
  root: string;
  type?: string;
  details?: string;
  /** Comma-separated contract paths. */
  affected?: string;
}

export interface Escalated {
  ok: true;
  taskId: string;
  escalationId: string;
  type: EscalationType;
  reportedBy: string;
  affected: string[];
  summary: string;
}

export type EscalateResult = Escalated | Refused;

// Project-relative state path with forward slashes.
function stateRel(name: StateName, base: string): string {
  const loc = resolveState(base);
  return path.relative(loc.projectRoot, statePath(loc, name)).split(path.sep).join('/');
}

/** `contractsBase` is where the default contract paths resolve from (the caller's cwd). */
export async function escalateTask(
  input: EscalateInput,
  deps: { contractsBase: string },
): Promise<EscalateResult> {
  const { taskId } = input;
  const requestedType = input.type?.trim();
  if (requestedType && !(ESCALATION_TYPES as readonly string[]).includes(requestedType)) {
    return refused('bad_type', `Unknown escalation type "${requestedType}". ` +
      `Use one of: ${ESCALATION_TYPES.join(', ')}`);
  }
  const escType = (requestedType || 'architectural_ambiguity') as EscalationType;
  const targetDir = path.resolve(input.root);
  const planPath = statePath(resolveState(targetDir), 'plan');
  let result = null as EscalateResult | null;

  await withPlanLock(planPath, (plan, ctx) => {
    const hit = findTask(plan, taskId);
    if (!hit) {
      ctx.abort();
      result = refused('not_found', `Task [${taskId}] not found in .ai/master_plan.json`);
      return;
    }
    const task = hit.task;
    const why = droppedRefusal(task);
    if (why) {
      ctx.abort();
      result = refused('dropped', why);
      return;
    }
    const affected = input.affected
      ? input.affected.split(',').map((s) => s.trim())
      : [stateRel('dbSchema', deps.contractsBase), stateRel('apiContracts', deps.contractsBase)];
    const summary = input.details || `Task ${taskId} blocked by ${escType}`;
    const reportedBy = task.assignedSubagent;
    // Locked append: the id is numbered under the escalation file lock, so concurrent
    // escalations (and circuit-breaker trips) never collide or overwrite each other.
    const escalationId = appendEscalation(
      targetDir,
      (id): EscalationRecord => ({
        id,
        taskId,
        type: escType,
        reportedBy,
        timestamp: new Date().toISOString(),
        summary,
        details: input.details || '',
        affectedContracts: affected,
        stage: 'pm',
        status: 'pending_review',
      }),
      { style: 'sequential', position: 'last', projectName: plan.projectName },
    );
    task.status = 'blocked';
    const escalationLine = `Escalated [${escalationId}]: ${summary}`;
    const earlierNotes = task.notes?.trim();
    task.notes = earlierNotes ? `${escalationLine}\n${earlierNotes}` : escalationLine;
    result = { ok: true, taskId, escalationId, type: escType, reportedBy, affected, summary };
  }).catch((err: unknown) => {
    if (!(err instanceof PlanSaveError) || !result?.ok) throw err;
    const text = `Escalation ${result.escalationId} was filed, but task ${taskId} is not marked blocked `
      + `because the plan could not be saved: ${err.reason}. Do not escalate again. `
      + `Block the task with: nativ task block ${taskId} --reason "<why>"`;
    throw new PlanSaveError(err.cause, text);
  });
  if (!result) return refused('no_plan', 'The plan could not be edited.');
  if (result.ok) emitTaskEvent(targetDir, taskId, 'escalate', undefined, result.type);
  return result;
}
