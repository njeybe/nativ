// The completion gate: test integrity, verification and their events.
import fs from 'node:fs';
import path from 'node:path';
import { resolveCliEntry, resolveGitHead, resolveMainRoot, resolveState, statePath } from '../modules/state/index.js';
import type { MasterPlanTask } from '../modules/state/index.js';
import { resolveActiveProfileSettings } from '../modules/settings/index.js';
import { resolveAgentId } from '../modules/plan/index.js';
import {
  CircuitBreaker, TestIntegrityGuard, runTaskVerification, evaluateSkip, digestFailure,
  resolveVerifyTimeout, formatDuration, isTimeout, extractCodes, runsFullSuite,
  submitJob, startDetached, markIntentToAdd, finishVerification, readJob, effectiveStatus, jobLogPath,
  treeFingerprint, pidAlive, createJob, updateJob, resultAcceptanceText,
} from '../modules/gate/index.js';
import { displayError, staticCheckText, type VerificationResult } from '../modules/gate/index.js';
import { recordGateResult } from '../modules/governance/index.js';
import { appendEvent, attemptFacts, cleanText, cleanPath, readEvents } from '../modules/insights/index.js';
import type { VerifyData, ActivityEvent } from '../modules/insights/index.js';
import { undoLesson, recordDelivery } from '../modules/learning/index.js';
import type { VerifyTimeout, JobRecord } from '../modules/gate/index.js';
import { GateJobDeps, CompleteInput, VerificationNote, CompleteInfo, CompleteResult, VerifyFailure } from './task-shared.js';
import { blockTask } from './task-block.js';
import { checkRefactor, refactorFailureText } from '../modules/gate/index.js';

/** A check killed by a signal within seconds ran no test, so it is not the code's fault. */
function isEarlyAbort(r: VerificationResult): boolean {
  if (r.success || r.skipped || isTimeout(r.error)) return false;
  return (r.exitCode ?? 0) >= 128 && r.durationMs < 10_000;
}

function laneEvent(root: string, taskId: string, kind: 'verify' | 'violation' | 'attempt', data: unknown): void {
  const by = cleanText(resolveAgentId());
  appendEvent(root, {
    v: 1,
    at: new Date().toISOString(),
    src: 'cli',
    lane: { id: `cli:${by ?? 'terminal'}` },
    task: { id: taskId, via: 'command' },
    kind,
    data,
  } as never);
}

/** Timing marker around a check; a write failure never changes the result. */
function emitAttempt(root: string, taskId: string, phase: 'start' | 'finish'): void {
  try {
    laneEvent(root, taskId, 'attempt', { phase });
  } catch {
    // Activity logging is best effort.
  }
}

/** Counts only: no output, digest text or messages reach the log. */
export async function emitVerifyEvent(root: string, taskId: string, r: VerificationResult): Promise<void> {
  try {
    const facts = r.skipped ? null : await attemptFacts(root, taskId);
    const failed = r.phases?.find((p) => !p.success);
    const issues = r.codeShape?.issues ?? [];
    const byKind: Record<string, number> = {};
    for (const i of issues) byKind[i.kind] = (byKind[i.kind] ?? 0) + 1;
    const data: Omit<VerifyData, 'cause'> & { cause?: 'timeout' | 'spawn' } = {
      pass: r.success, durationMs: r.durationMs, exitCode: r.exitCode,
    };
    if (!r.success && r.cause) data.cause = r.cause;
    if (facts) Object.assign(data, facts);
    const phase = cleanText(failed?.name);
    if (phase) data.failedPhase = phase;
    if (r.skipped) data.skipped = true;
    const codes = r.success ? [] : extractCodes(`${r.stdout ?? ''}\n${r.stderr ?? ''}`);
    if (codes.length) data.codes = codes;
    if (issues.length) data.shape = { issues: issues.length, byKind };
    laneEvent(root, taskId, 'verify', data);
  } catch {
    // Activity logging is best effort.
  }
}

/** Lesson ids the task received at `task next`, from the activity log. */
function deliveredLessons(events: ActivityEvent[], taskId: string): string[] {
  const ids = events
    .filter((e) => e.kind === 'task' && e.task?.id === taskId)
    .flatMap((e) => (e.data as { learningsDelivered?: string[] }).learningsDelivered ?? []);
  return [...new Set(ids)];
}

/** On a task's first checked attempt, feeds its result to each lesson it was given. */
export function updateLessonEffects(root: string, taskId: string, firstTry: boolean): void {
  const events = readEvents(root).events;
  const attempts = events.filter((e) => e.kind === 'verify' && e.task?.id === taskId);
  if (attempts.length !== 1) return;
  const at = new Date().toISOString();
  for (const id of deliveredLessons(events, taskId)) {
    // undoLesson serves as the locked, status-guarded writer.
    const refusal = undoLesson(root, id, 'approved', (rec) => {
      if (rec.effect) rec.effect = recordDelivery(rec.effect, firstTry, at);
    });
    if (refusal) process.stderr.write(`lesson effect not updated: ${refusal}\n`);
  }
}

/** One violation event per file the integrity guard refused; paths only, no content. */
function emitIntegrityViolations(root: string, taskId: string, paths: string[]): void {
  try {
    for (const p of paths) {
      const data = { rule: 'test_integrity', mode: 'block', tool: 'task complete', path: cleanPath(p) ?? '' };
      laneEvent(root, taskId, 'violation', data);
    }
  } catch {
    // Activity logging is best effort.
  }
}

export function checkIntegrity(
  input: CompleteInput, taskId: string, targetDir: string, workDir: string = targetDir,
): CompleteResult | CompleteInfo | null {
  const integrity = TestIntegrityGuard.evaluate(workDir, taskId);
  if (integrity.approved) return null;
  if (input.skipVerify && input.humanTerminal) {
    return { integrityOverride: { taskId, details: integrity.findings.map((f) => f.detail) } };
  }
  const affected = [...new Set(integrity.findings.map((f) => f.path))];
  emitIntegrityViolations(targetDir, taskId, affected);
  const { state, escalationId, proposal } = CircuitBreaker.recordGuardViolation(
    targetDir,
    taskId,
    integrity,
    {
      escalationType: 'architectural_ambiguity',
      affected,
      intent: `Complete task ${taskId} with modified test suites`,
    },
    () => TestIntegrityGuard.proposeRestoration(targetDir, integrity),
  );
  const restore = proposal?.kind === 'restore_tests'
    ? { proposalId: proposal.proposalId, command: proposal.commands[0] }
    : undefined;
  return {
    ok: false,
    code: 'integrity',
    reason: integrity.message,
    integrity: {
      taskId,
      message: integrity.message,
      findings: integrity.findings.map((f) => ({ rule: f.rule, detail: f.detail })),
      comparedTo: integrity.baselineRecorded ? 'the commit recorded at task start' : 'HEAD',
      baselineRef: integrity.baselineRef?.slice(0, 12),
      failures: state.consecutiveFailures,
      maxThreshold: state.maxThreshold,
      tripped: state.tripped,
      escalationId,
      proposal: restore,
    },
  };
}

/** A refactor task's extra checks; a finding turns the passing check into a failed attempt. */
async function withRefactorChecks(
  task: MasterPlanTask, root: string, workDir: string, timeoutMs: number, result: VerificationResult,
): Promise<VerificationResult> {
  if (!task.refactor || result.skipped || !result.success) return result;
  const outcome = await checkRefactor(root, workDir, task, timeoutMs, result);
  const warnings = [...(result.warnings ?? []), ...outcome.notes];
  if (!outcome.findings.length) return { ...result, warnings };
  const error = `Refactor check failed:\n${refactorFailureText(outcome.findings)}`;
  return { ...result, success: false, exitCode: 1, error, warnings };
}

type Gate = { stop: CompleteResult } | { vResult: VerificationResult; note?: VerificationNote };

export async function runGate(
  input: CompleteInput, task: MasterPlanTask, targetDir: string, workDir: string = targetDir,
): Promise<Gate> {
  const taskId = task.id;
  if (input.skipVerify) {
    const bypassed = gitState(workDir);
    // A bypass still records the accepted state: the merge then catches later
    // edits, where --force would skip every merge check.
    if (bypassed) recordVerifiedJob(targetDir, task, bypassed);
    const vResult: VerificationResult = {
      command: task.verificationCommand || 'none', durationMs: 0, exitCode: 0,
      stdout: '', stderr: '', skipped: true, success: true,
    };
    return { vResult, note: { kind: 'bypassed', taskId } };
  }
  const profile = resolveActiveProfileSettings(resolveMainRoot(path.resolve(input.root)));
  const limit = resolveVerifyTimeout(targetDir, task, input.timeout);
  emitAttempt(targetDir, taskId, 'start');
  await markIntentToAdd(workDir, task.targetFiles ?? []);
  const ran = await runCheck(input, task, workDir, targetDir, limit);
  if ('stop' in ran) return ran;
  const vResult = await withRefactorChecks(task, targetDir, workDir, limit.ms, ran.vResult);
  emitAttempt(targetDir, taskId, 'finish');
  const timedOut = !vResult.success && isTimeout(vResult.error);
  await emitVerifyEvent(targetDir, taskId, vResult);
  if (!isEarlyAbort(vResult)) updateLessonEffects(targetDir, taskId, vResult.success);
  if (isEarlyAbort(vResult)) {
    const reason = `Verification aborted early (exit code ${vResult.exitCode}) before any test ran.`;
    return { stop: { ok: false, code: 'aborted_early', reason, exitCode: vResult.exitCode } };
  }
  const attempt = vResult.skipped ? null : recordGateResult(targetDir, taskId, vResult.success, timedOut);
  if (timedOut) {
    const took = formatDuration(vResult.durationMs);
    const blocked = attempt?.exhausted
      ? await blockTask({ taskId, reason: 'Verification timed out twice (gate)', root: targetDir })
      : undefined;
    const reason = `Verification timed out after ${took} (limit from ${limit.source})`;
    return { stop: { ok: false, code: 'timeout', taskId, reason, took, source: limit.source, blocked } };
  }
  if (!vResult.success) return { stop: await verifyFailed(task, vResult, targetDir, attempt?.exhausted) };
  if (vResult.skipped) {
    const skip = evaluateSkip(task, profile.skippedCheck);
    if (skip.action === 'block') {
      const reason = `Task [${taskId}] cannot complete: ${skip.message}`;
      return { stop: { ok: false, code: 'skip_blocked', reason, status: task.status } };
    }
    // A skip the gate accepts still records the accepted state: the merge then
    // catches later edits, where --force would skip every merge check.
    recordPassedState(targetDir, task, workDir);
    const warn = skip.action === 'warn' ? skip.message : undefined;
    const staticText = staticCheckText(vResult);
    const warnings = vResult.warnings;
    const note: VerificationNote = { kind: 'skipped', warn, taskId };
    if (staticText) note.staticText = staticText;
    if (warnings) note.warnings = warnings;
    return { vResult, note };
  }
  recordPassedState(targetDir, task, workDir);
  const elapsed = (vResult.durationMs / 1000).toFixed(2);
  const note: VerificationNote = {
    kind: 'passed', elapsed, isolation: vResult.isolation ?? 'none',
    command: task.verificationCommand, warnings: vResult.warnings ?? [],
    staticText: staticCheckText(vResult),
    acceptanceText: resultAcceptanceText(vResult, taskId) || undefined,
  };
  return { vResult, note };
}

type Ran = { vResult: VerificationResult } | { stop: CompleteResult };

const CLI_ENTRY = resolveCliEntry(import.meta.url);
const POLL_MS = 1000;
const WAIT_SLACK_MS = 120_000;

function startWorker(job: JobRecord, jobsDir: string): void {
  startDetached(job, { entry: CLI_ENTRY, jobsDir });
}

type GitState = { commit: string; fingerprint: string };

// Null without a commit, so no record. With paths the fingerprint covers only them;
// without paths it covers the whole worktree.
function gitState(dir: string, paths?: string[]): GitState | null {
  const commit = resolveGitHead(dir);
  if (!commit) return null;
  return { commit, fingerprint: treeFingerprint(dir, paths) };
}

// Read after the check passed: files the check itself wrote belong to the record.
function recordPassedState(targetDir: string, task: MasterPlanTask, workDir: string): void {
  const state = gitState(workDir);
  if (state) recordVerifiedJob(targetDir, task, state);
}

// Records what a passing check ran against as a finished job, for the merge gate. The changed
// command text keeps a later check from reusing it as a result.
function recordVerifiedJob(
  targetDir: string, task: MasterPlanTask, state: GitState,
): void {
  const jobsDir = statePath(resolveState(targetDir), 'jobsDir');
  const job = createJob(jobsDir, {
    root: targetDir, taskId: task.id, command: `verified: ${task.verificationCommand}`,
    timeoutMs: 0, ...state,
  });
  updateJob(jobsDir, job.id, { status: 'passed', exitCode: 0, finishedAt: Date.now() });
}

function readJobLog(jobsDir: string, id: string): string {
  const logFile = jobLogPath(jobsDir, id);
  return fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '';
}

// Only the three-line blocked-folder message: a crashed worker may leave other output in the log.
export function blockedFolderNote(log: string): string | null {
  const lines = log.split('\n');
  const start = lines.findIndex((line) => line.startsWith('nativ could not write '));
  return start < 0 ? null : lines.slice(start, start + 3).join('\n');
}

function jobResult(command: string, jobsDir: string, id: string): VerificationResult {
  const job = readJob(jobsDir, id)!;
  const log = readJobLog(jobsDir, id);
  const success = job.status === 'passed';
  const durationMs = (job.finishedAt ?? Date.now()) - (job.startedAt ?? job.createdAt);
  const result: VerificationResult = {
    command, durationMs, exitCode: job.exitCode ?? 1, stdout: log, stderr: '', success,
    isolation: job.ranIsolation ?? 'none',
  };
  if (job.warnings?.length) result.warnings = [...job.warnings];
  if (success || !log.includes('[timeout]')) return result;
  return { ...result, error: `Command timed out after ${job.timeoutMs}ms`, cause: 'timeout' };
}

async function pollJob(jobsDir: string, id: string, deadline: number, deps: GateJobDeps) {
  const isAlive = deps.isAlive ?? pidAlive;
  for (;;) {
    const status = effectiveStatus(readJob(jobsDir, id)!, Date.now(), isAlive);
    if (status === 'passed' || status === 'failed' || status === 'lost') return status;
    if (Date.now() >= deadline) return 'pending';
    await new Promise((r) => setTimeout(r, deps.pollMs ?? POLL_MS));
  }
}

/** Runs a full-suite check as a background job: joins, reuses or starts one, then waits. */
async function runJobCheck(
  input: CompleteInput, task: MasterPlanTask, workDir: string, targetDir: string, limit: VerifyTimeout,
): Promise<Ran> {
  const deps = input.jobDeps ?? {};
  const command = task.verificationCommand!;
  const jobsDir = statePath(resolveState(targetDir), 'jobsDir');
  const settings = resolveActiveProfileSettings(resolveMainRoot(workDir));
  const isolation = input.isolation ?? settings.verifyIsolation;
  const git = gitState(workDir, task.targetFiles);
  // Without git nothing proves the tree is unchanged, so the key is never reused.
  const submitted = submitJob({
    root: workDir, taskId: task.id, command, jobsDir, timeoutMs: limit.ms, isolation,
    commit: git?.commit ?? 'no-git',
    fingerprint: git?.fingerprint ?? `no-git-${Date.now()}`,
    isAlive: deps.isAlive,
  });
  const job = submitted.job;
  if (!submitted.joined && !submitted.reused) await (deps.start ?? startWorker)(job, jobsDir);
  const deadline = Date.now() + (input.waitMs ?? limit.ms + WAIT_SLACK_MS);
  const status = await pollJob(jobsDir, job.id, deadline, deps);
  if (status === 'pending') {
    const reason = `Check still running as job ${job.id}. Not counted as an attempt. ` +
      `Run \`nativ task complete ${task.id}\` again to join it.`;
    return { stop: { ok: false, code: 'pending', pending: true, jobId: job.id, reason } };
  }
  if (status === 'lost') {
    const note = blockedFolderNote(readJobLog(jobsDir, job.id));
    const cause = note ?? `Check job ${job.id} stopped without a result.`;
    const reason = `${cause}\nNot counted as an attempt. ` +
      `Run \`nativ task complete ${task.id}\` again to start a new check.`;
    return { stop: { ok: false, code: 'job_lost', jobId: job.id, reason } };
  }
  const ran = jobResult(command, jobsDir, job.id);
  const opts = { cwd: workDir, timeout: limit.ms, isolation, acceptanceSource: 'complete' as const };
  return { vResult: await finishVerification(task, opts, ran, settings.verifyIsolationFailure) };
}

async function runCheck(
  input: CompleteInput, task: MasterPlanTask, workDir: string, targetDir: string, limit: VerifyTimeout,
): Promise<Ran> {
  const isFull = input.jobDeps?.isFullSuite ?? runsFullSuite;
  if (isFull(task.verificationCommand)) return runJobCheck(input, task, workDir, targetDir, limit);
  const opts = {
    cwd: workDir, timeout: limit.ms, isolation: input.isolation, acceptanceSource: 'complete' as const,
  };
  return { vResult: await runTaskVerification(task, opts) };
}

async function verifyFailed(
  task: MasterPlanTask, vResult: VerificationResult, targetDir: string, exhausted?: boolean,
): Promise<CompleteResult> {
  const taskId = task.id;
  const digest = digestFailure(targetDir, taskId, vResult);
  const error = displayError(vResult);
  const failure: VerifyFailure = {
    taskId,
    exitCode: vResult.exitCode,
    phase: vResult.phases?.find((p) => !p.success)?.name,
    command: vResult.command,
    stderr: digest.stderr,
    stdout: digest.stdout,
    error: error && !vResult.stderr?.includes(error) ? error : undefined,
    logFile: digest.logFile ?? undefined,
    status: task.status,
    staticText: staticCheckText(vResult),
    ruleFindings: vResult.ruleFindings,
    acceptanceText: resultAcceptanceText(vResult, taskId) || undefined,
  };
  const blocked = exhausted
    ? await blockTask({ taskId, reason: 'Verification failed after 3 attempts (gate)', root: targetDir })
    : undefined;
  const reason = `Task [${taskId}] verification FAILED with exit code ${vResult.exitCode}:`;
  return { ok: false, code: 'verify_failed', reason, failure, blocked };
}
