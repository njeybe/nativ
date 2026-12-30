import fs from 'node:fs';
import {
  loadMasterPlan, runTaskVerification, staticCheckText, type VerificationResult,
} from '../core/verifier.js';
import { displayError, resultAcceptanceText } from '../modules/gate/index.js';
import { mergeChecked, withMergeLock } from './checked-merge.js';
import { shrinkBaseline, type BaselineEntry } from '../modules/guards/index.js';
import { formatDuration, isTimeout, resolveVerifyTimeout } from '../core/verify-timeout.js';
import { appendEvent } from '../core/activity/event-log.js';
import { attemptFacts } from '../core/activity/attempt-facts.js';
import type { EventLane, VerifyData } from '../core/activity/event-types.js';
import type { MasterPlanTask } from '../scanner/types.js';
import type { ActiveRun, RunnerRecord } from './types.js';

/** pass, fail or timeout; a timed-out check is never a pass. */
export type VerifyStepOutcome = 'pass' | 'fail' | 'timeout';

export async function runTaskVerificationStep(
  rootDir: string,
  run: ActiveRun,
  task: MasterPlanTask,
  emitStatus: (record: RunnerRecord) => void,
  appendLog: (run: ActiveRun, stream: 'stdout' | 'stderr', chunk: string) => void
): Promise<VerifyStepOutcome> {
  const { record } = run;
  record.status = 'verifying';
  emitStatus(record);

  // Same limit and same timeout signal as the chat gate.
  const limit = resolveVerifyTimeout(rootDir, task);
  emitAttemptEvent(rootDir, run, 'start');
  const result: VerificationResult = await runTaskVerification(task, {
    cwd: record.worktreeDir,
    configDir: rootDir,
    timeout: limit.ms,
    acceptanceSource: 'runner',
  });
  emitAttemptEvent(rootDir, run, 'finish');
  const timedOut = !result.success && isTimeout(result.error);
  const error = timedOut
    ? `Verification timed out after ${formatDuration(result.durationMs)} (limit from ${limit.source})`
    : result.error;
  const phases = result.phases?.map(({ name, success, durationMs }) => ({ name, success, durationMs }));
  record.verification = {
    command: result.command,
    success: result.success,
    exitCode: result.exitCode,
    durationMs: result.durationMs,
    skipped: Boolean(result.skipped),
    ...(error ? { error } : {}),
    ...(phases ? { phases } : {}),
    ...(result.ruleFindings ? { ruleFindings: result.ruleFindings } : {}),
    ...(result.acceptance ? { acceptance: acceptanceCounts(result.acceptance) } : {}),
  };

  await emitRunnerVerifyEvent(rootDir, run, result);
  writeCheckLine(run, result, error);

  const shape = staticCheckText(result);
  const acceptance = resultAcceptanceText(result, run.record.taskId);
  const output = [result.stdout, result.stderr, shape, acceptance, displayError(result)].filter(Boolean).join('\n');
  if (output) appendLog(run, 'stdout', `\n[supervisor] verification output:\n${output}\n`);
  if (result.success) return 'pass';
  return timedOut ? 'timeout' : 'fail';
}

function acceptanceCounts(report: NonNullable<VerificationResult['acceptance']>) {
  return { mode: report.mode, ...report.counts };
}

/** Run lane with the model and effort the run was sent with. */
export function runLane(
  record: Pick<RunnerRecord, 'runId' | 'model' | 'thinking'>,
): EventLane {
  const { runId, model, thinking } = record;
  const effort = thinking?.effort;
  return {
    id: `run:${runId}`, runId,
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
  };
}

/** Attempt start or finish on the run lane. Best effort; never changes the check. */
function emitAttemptEvent(rootDir: string, run: ActiveRun, phase: 'start' | 'finish'): void {
  try {
    const { taskId } = run.record;
    appendEvent(rootDir, {
      v: 1,
      at: new Date().toISOString(),
      src: 'runner',
      lane: runLane(run.record),
      task: { id: taskId, via: 'env' },
      kind: 'attempt',
      data: { phase },
    });
  } catch {
    // Activity logging is best effort.
  }
}

const attempts = new WeakMap<ActiveRun, number>();

/** One check line per gate run in the run's transcript; the writer redacts and caps raw. */
function writeCheckLine(run: ActiveRun, result: VerificationResult, error?: string): void {
  const attempt = (attempts.get(run) ?? 0) + 1;
  attempts.set(run, attempt);
  const shape = staticCheckText(result);
  const acceptance = resultAcceptanceText(result, run.record.taskId);
  const raw = [result.stdout, result.stderr, shape, acceptance, displayError(result)].filter(Boolean).join('\n');
  const summary = result.success ? 'Passed' : error || 'Failed';
  run.transcript?.write('check', {
    command: result.command, attempt, pass: result.success, summary, raw,
  });
}

/** One verify event per gate run, on the run lane. Counts and a hash only. Best effort. */
async function emitRunnerVerifyEvent(
  rootDir: string,
  run: ActiveRun,
  result: VerificationResult
): Promise<void> {
  try {
    const { taskId } = run.record;
    const data: Omit<VerifyData, 'cause'> & { cause?: 'timeout' | 'spawn' } = {
      pass: result.success, durationMs: result.durationMs,
    };
    if (result.exitCode !== undefined) data.exitCode = result.exitCode;
    if (!result.success && result.cause) data.cause = result.cause;
    if (result.skipped) data.skipped = true;
    const facts = result.skipped ? null : await attemptFacts(rootDir, taskId);
    if (facts) Object.assign(data, facts);
    const failed = result.phases?.find((p) => !p.success);
    if (failed) data.failedPhase = failed.name;
    appendEvent(rootDir, {
      v: 1,
      at: new Date().toISOString(),
      src: 'runner',
      lane: runLane(run.record),
      task: { id: taskId, via: 'env' },
      kind: 'verify',
      data: data as VerifyData,
    });
  } catch {
    // Activity logging is best effort.
  }
}

/** Quiet counterpart to `nativ worktree merge`: same checked merge, no stdout noise inside a server. */
export async function mergeWorktreeStep(
  rootDir: string,
  run: ActiveRun,
  task: MasterPlanTask,
  appendLog: (run: ActiveRun, stream: 'stdout' | 'stderr', chunk: string) => void
): Promise<void> {
  const progress = (text: string) => appendLog(run, 'stdout', `\n[supervisor] ${text}\n`);
  const merge = () => mergeChecked(rootDir, run.record.taskId, { progress });
  const outcome = await withMergeLock(rootDir, merge);
  // A clash ends the run as failed; the message names the task it clashes with.
  if (!outcome.merged) throw new Error(outcome.message);
  appendLog(run, 'stdout', `\n[supervisor] ${outcome.message}\n`);
  await shrinkMergedBaseline(rootDir, run, task, appendLog);
}

/** A fix that the automatic merge brought in leaves the baseline. A failure is logged, never thrown. */
async function shrinkMergedBaseline(
  rootDir: string,
  run: ActiveRun,
  task: MasterPlanTask,
  appendLog: (run: ActiveRun, stream: 'stdout' | 'stderr', chunk: string) => void
): Promise<void> {
  // Without files the check would cover the whole project, which is not this task's change.
  if (!task.targetFiles?.length) return;
  try {
    const removed = await shrinkBaseline(rootDir, task.targetFiles, task.id);
    if (removed.length) appendLog(run, 'stdout', `\n[supervisor] ${baselineSummary(removed)}\n`);
  } catch (error) {
    const message = (error as Error).message.split('\n')[0];
    appendLog(run, 'stderr', `\n[supervisor] rule baseline not updated: ${message}\n`);
  }
}

function baselineSummary(removed: BaselineEntry[]): string {
  const rules = [...new Set(removed.map((entry) => entry.rule))].sort();
  const count = removed.length;
  return `Rule baseline: ${count} ${count === 1 ? 'entry' : 'entries'} fixed and removed (${rules.join(', ')})`;
}

export function resetLogFile(runsDir: string, record: RunnerRecord): void {
  try {
    fs.mkdirSync(runsDir, { recursive: true });
    fs.writeFileSync(record.logFile, '', 'utf8');
  } catch {
    // A read-only workspace must not abort the run; logs stay in memory.
  }
}
