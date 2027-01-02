// Complete use case.
import fs from 'node:fs';
import path from 'node:path';
import { loadPlan, redactSecrets, resolveMainRoot } from '../modules/state/index.js';
import { loadSettings, resolveActiveProfileSettings } from '../modules/settings/index.js';
import {
  compareRunCount, evaluateSkip, resolveVerifyTimeout, reviewTests, saveTestReview,
  testReviewLines,
} from '../modules/gate/index.js';
import type { TestReview } from '../modules/gate/index.js';
import type { MasterPlan, MasterPlanTask } from '../modules/state/index.js';
import {
  claimConflict, droppedRefusal, resolveAgentId, isSettled, settleMilestone, planStore,
} from '../modules/plan/index.js';
import { CircuitBreaker } from '../modules/gate/index.js';
import {
  closeEscalationsForTask, loadLedger, recordGateLeftovers, checkOutcomeText, describeOutcomeErrors,
} from '../modules/governance/index.js';
import { MAX_TASK_CHANGE_BYTES, recordTaskComplete, taskChanges } from '../modules/insights/index.js';
import type { TaskChangesFact } from '../modules/insights/index.js';
import {
  findTask, editPlan, emitTaskEvent, startCheckout, recordOverride, refused, withoutBookkeeping,
  CompleteInput, CompleteInfo, CompleteResult,
} from './task-shared.js';
import { checkIntegrity, runGate } from './task-gate.js';
import { runProjectChecks } from './project-checks.js';
import { checkTaskChange, checkTaskScope, snapshotDirtyFiles, gateOutput } from './task-change-check.js';
import { propertyHint } from './property-hint.js';
import { shrinkTaskBaseline } from './baseline-shrink.js';

/** Why completion must not write: the task changed under us while verification ran. */
function changedDuringVerification(
  task: MasterPlanTask,
  seen: { status: string; claimedBy?: string },
  agent: string | undefined,
): string | null {
  if (task.status === 'completed') return `Task [${task.id}] is already completed; nothing to change.`;
  if (task.status === 'blocked' && seen.status !== 'blocked') {
    return `Task [${task.id}] was blocked while verification ran${task.notes ? ` (${task.notes})` : ''}.`;
  }
  const now = task.claimedBy;
  if (now && now !== seen.claimedBy && now !== agent) {
    return `Task [${task.id}] is already claimed by ${now} since ${task.claimedAt}. ` +
      'Pick another task with `nativ task next`.';
  }
  return null;
}

/** The plan, or why it cannot be read; the plan file loader's own printing is switched off. */
function readPlanFile(planPath: string): { plan: MasterPlan } | { code: 'no_plan' | 'unreadable'; reason: string } {
  const plan = loadPlan(planPath, { silent: true });
  if (plan) return { plan };
  if (!fs.existsSync(planPath)) return { code: 'no_plan', reason: `No plan found at: ${planPath}` };
  try {
    JSON.parse(fs.readFileSync(planPath, 'utf8'));
    return { code: 'unreadable', reason: 'Failed to parse the plan' };
  } catch (err) {
    return { code: 'unreadable', reason: `Failed to parse the plan: ${(err as Error).message}` };
  }
}

/** Marks the task completed under the plan file lock; a refusal here means it changed during the check. */
async function writeCompletion(
  input: CompleteInput, info: CompleteInfo, seen: { status: string; claimedBy?: string }, agent?: string,
) {
  const { taskId, root: targetDir } = input;
  let outcome: CompleteResult | null = null;
  let written = false;
  let milestone: { id: string; next?: { id: string; name: string } } | undefined;
  await editPlan(targetDir, (plan, ctx) => {
    const hit = findTask(plan, taskId);
    if (!hit) {
      ctx.abort();
      info.lateNotFound = `Task [${taskId}] not found in the plan`;
      return;
    }
    const why = droppedRefusal(hit.task) ?? changedDuringVerification(hit.task, seen, agent);
    if (why) {
      ctx.abort();
      outcome = { ok: false, code: 'changed', reason: why, info };
      return;
    }
    if (input.skipVerify) recordOverride(hit.task, 'complete --no-verify', targetDir);
    hit.task.status = 'completed';
    hit.task.completedAt = new Date().toISOString();
    delete hit.task.claimedBy;
    delete hit.task.claimedAt;
    delete hit.task.pendingQuestion;
    if (input.notes) hit.task.notes = input.notes;
    if (input.result !== undefined) hit.task.outcome = { ...hit.task.outcome, result: input.result.trim() };
    written = true;
    // Completed and dropped tasks both settle a milestone
    if (hit.milestone.tasks.every(isSettled)) {
      const { next } = settleMilestone(plan, hit.milestone);
      milestone = { id: hit.milestone.id, next: next ? { id: next.id, name: next.name } : undefined };
    }
  });
  return { outcome, written, milestone };
}

export async function completeTask(input: CompleteInput): Promise<CompleteResult> {
  const { taskId } = input;
  const resultErrors = checkOutcomeText('result', input.result);
  if (resultErrors.length) return { ok: false, code: 'invalid_outcome', reason: describeOutcomeErrors(resultErrors) };
  const targetDir = path.resolve(input.root);
  const planPath = planStore.planStorePath(targetDir);
  const read = readPlanFile(planPath);
  if (!('plan' in read)) return { ok: false, code: read.code, reason: read.reason, path: planPath } as CompleteResult;
  const hit = findTask(read.plan, taskId);
  if (!hit) return refused('not_found', `Task [${taskId}] not found in the plan`) as CompleteResult;
  const task = hit.task;
  const agent = resolveAgentId();
  const early = droppedRefusal(task) ?? blockedRefusal(task) ?? claimConflict(task, agent);
  if (early) return { ok: false, code: task.status === 'blocked' ? 'blocked' : 'claim', reason: early };
  const seen = { status: task.status, claimedBy: task.claimedBy };

  const info: CompleteInfo = {};
  const workDir = startCheckout(targetDir, taskId);
  const guard = checkIntegrity(input, taskId, targetDir, workDir);
  if (guard && 'ok' in guard) return guard;
  if (guard) Object.assign(info, guard);

  if (!input.skipVerify) {
    // A missing real check is the more basic fault and needs no git read
    const noCheck = missingCheckRefusal(task, targetDir);
    if (noCheck) return noCheck;
    const unchanged = await checkTaskChange(targetDir, task, workDir);
    if (unchanged) return unchanged as CompleteResult;
    const outside = await checkTaskScope(targetDir, task, workDir);
    if (outside) return outside as CompleteResult;
  }
  // A joined run keeps the earlier base: the job started before this call.
  const beforeGate = loadLedger(targetDir)[taskId]?.gatePendingBase
    ?? await snapshotDirtyFiles(targetDir, workDir);
  // The task's own passing check resets the failure count; project checks need the earlier one.
  const priorFailures = loadLedger(targetDir)[taskId]?.verifyFailures ?? 0;
  const gate = await runGate(input, task, targetDir, workDir);
  const afterGate = await snapshotDirtyFiles(targetDir, workDir);
  const stillRunning = 'stop' in gate && 'pending' in gate.stop && gate.stop.pending === true;
  const pendingBase = stillRunning ? beforeGate : undefined;
  recordGateLeftovers(targetDir, taskId, gateOutput(beforeGate, afterGate), pendingBase);
  if ('stop' in gate) return gate.stop;
  info.verification = gate.note;
  const hint = propertyHintFor(task, targetDir);
  if (hint) info.propertyHint = hint;
  if (gate.note?.kind === 'passed') {
    const project = await runProjectChecks(input, task, targetDir, workDir, priorFailures);
    if ('stop' in project) return project.stop;
    gate.note.warnings.push(...project.notes);
  }

  // Read before the start commit is cleared below; afterwards git cannot say what this task changed.
  const changes = await changesFact(targetDir, taskId);
  const timeoutMs = resolveVerifyTimeout(targetDir, task, input.timeout).ms;
  const keepRefused = info.integrityOverride !== undefined;
  const review = await compareRunCount({
    root: targetDir,
    workDir,
    task,
    gate: gate.vResult,
    timeoutMs,
    review: reviewTests(targetDir, workDir, task, { keepRefused }),
  });
  const done = await writeCompletion({ ...input, root: targetDir }, info, seen, agent);
  if (done.outcome) return done.outcome;
  if (done.written) emitTaskEvent(targetDir, taskId, 'complete', agent, undefined, changes);
  if (done.written) keepTestReview(targetDir, taskId, review, info);
  // A worktree's fix is not in the main checkout yet; its merge shrinks the baseline instead.
  if (done.written && workDir === targetDir) await shrinkTaskBaseline(targetDir, task);
  CircuitBreaker.recordSuccess(targetDir, taskId);
  CircuitBreaker.clearBaseline(targetDir, taskId);
  const closed = closeEscalationsForTask(targetDir, taskId, 'Closed automatically: the task was completed.');
  try {
    await recordTaskComplete(targetDir, task, gate.vResult, input.notes);
  } catch {
    // Non-fatal telemetry recording
  }
  return { ok: true, task, info, milestone: done.milestone, closed };
}

/** The property suggestion for the task; null when acceptance mode is off. */
function propertyHintFor(task: MasterPlanTask, targetDir: string): string | null {
  if (loadSettings(targetDir).acceptance.mode === 'off') return null;
  return propertyHint(task.acceptanceCriteria ?? [], task.acceptanceMap);
}

/** The task's changed paths for the complete event; null without git or a start commit. */
async function changesFact(root: string, taskId: string): Promise<TaskChangesFact | undefined> {
  try {
    const c = await taskChanges(root, taskId);
    const files = withoutBookkeeping(root, c.files.map((f) => f.path)).sort();
    const kept: string[] = [];
    let bytes = 0;
    for (const f of files) {
      bytes += Buffer.byteLength(JSON.stringify(f)) + 1;
      if (bytes > MAX_TASK_CHANGE_BYTES) break;
      kept.push(f);
    }
    const more = files.length - kept.length;
    return { scope: c.scope, base: c.base, files: kept, ...(more > 0 ? { more } : {}) };
  } catch {
    return undefined;
  }
}

/** Saves the task's test record and sets the lines to show; a failed save is said, not thrown. */
function keepTestReview(root: string, taskId: string, review: TestReview, info: CompleteInfo): void {
  const lines = testReviewLines(review, taskId);
  try {
    saveTestReview(root, taskId, review, new Date().toISOString());
  } catch (err) {
    const why = (err as Error).message;
    const note = `Could not save the record of this task's test changes (${why}).`;
    lines.push(redactSecrets(`${note} The task is still completed.`));
  }
  if (lines.length > 0) info.testReview = lines;
}

function missingCheckRefusal(task: MasterPlanTask, targetDir: string): CompleteResult | null {
  const command = (task.verificationCommand ?? '').trim().toLowerCase();
  if (command && command !== 'none' && command !== 'skip') return null;
  const profile = resolveActiveProfileSettings(resolveMainRoot(targetDir));
  const skip = evaluateSkip(task, profile.skippedCheck);
  if (skip.action !== 'block') return null;
  const reason = `Task [${task.id}] cannot complete: ${skip.message}`;
  return { ok: false, code: 'skip_blocked', reason, status: task.status };
}

function blockedRefusal(task: MasterPlanTask): string | null {
  if (task.status !== 'blocked') return null;
  return `Task [${task.id}] is blocked and cannot complete. A person releases it with ` +
    `nativ task start ${task.id} --force in a terminal.`;
}
