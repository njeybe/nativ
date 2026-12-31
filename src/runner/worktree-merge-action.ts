import fs from 'node:fs';
import pc from 'picocolors';
import type { MasterPlan, MasterPlanTask } from '../modules/state/index.js';
import { resolveGitHead, resolveProjectRoot, resolveState, statePath, worktreeDirFor } from '../modules/state/index.js';
import { listJobs, treeFingerprint, type MergeCheck } from '../modules/gate/index.js';
import { CircuitBreaker } from '../modules/contracts/index.js';
import { WorktreeMergeError } from '../core/worktree-merge.js';
import { formatDriftGate, mergeDriftGate, type DriftGate, type DriftIssue } from '../modules/guards/index.js';
import { Out, checkTaskId, isGitRepo, loadPlan, type WorktreeOutcome } from './worktree-actions.js';
import {
  mergeChecked, withMergeLock, type ClashOutcome, type MergedOutcome,
} from './checked-merge.js';

export interface WorktreeMergeOptions {
  force?: boolean;
  json?: boolean;
  /** Told before each check of the combined result, in plain words. */
  progress?: (text: string) => void;
}

export interface WorktreeMergeResult {
  success: boolean;
  taskId: string;
  branch: string;
  merged: boolean;
  /** Uncommitted agent work was committed on the agent branch before merging. */
  committedPendingWork?: boolean;
  message: string;
  /** Contract drift that warns but does not block, in the files the branch changed. */
  contractDrift?: DriftIssue[];
  /** The combined result that was checked before the merge. */
  combined?: { commit: string; checks: MergeCheck[] };
}

type Gate = { ok: true; drift: DriftGate | null } | { ok: false };

/** A reason when the worktree changed after the task's passing check or has no record of one. */
function changedAfterCheck(rootDir: string, task: MasterPlanTask): string | null {
  const jobsDir = statePath(resolveState(rootDir), 'jobsDir');
  const passed = listJobs(jobsDir).filter((j) => j.taskId === task.id && j.status === 'passed');
  const verified = passed.at(-1);
  const dir = worktreeDirFor(resolveState(rootDir), task.id);
  if (!fs.existsSync(dir)) return null;
  if (!verified) {
    return `[GATEKEEPER REJECTED] nativ has no record of what the check of '${task.id}' verified, `
      + 'for example a task completed before 3.9.0. Review the worktree\'s diff, then merge with '
      + '--force or add a follow-up task. (Use --force to override)';
  }
  const commit = resolveGitHead(dir);
  if (!commit) {
    return `[GATEKEEPER REJECTED] nativ cannot read the commit of the worktree of '${task.id}'. `
      + 'Check the worktree, or merge with --force. (Use --force to override)';
  }
  const fingerprint = treeFingerprint(dir);
  if (commit === verified.commit && fingerprint === verified.fingerprint) return null;
  return `[GATEKEEPER REJECTED] The worktree of '${task.id}' changed after the task's check passed. `
    + 'Open a reopened or follow-up task so a check covers the change. (Use --force to override)';
}

function driftGateFor(rootDir: string, taskId: string, targetFiles?: string[]): DriftGate | null {
  try {
    return mergeDriftGate(rootDir, taskId, targetFiles);
  } catch {
    return null; // advisory: a check that cannot run never blocks a merge
  }
}

function taskIn(plan: MasterPlan, taskId: string): MasterPlanTask | null {
  return plan.milestones.flatMap((m) => m.tasks).find((t) => t.id === taskId) ?? null;
}

/** Prints a refusal the way this command prints one, and marks the run failed. */
function refuse(o: Out, json: boolean | undefined, msg: string, extra: object = {}): Gate {
  if (json) o.log(JSON.stringify({ success: false, error: msg, ...extra }, null, 2));
  else o.err(pc.red(`\n✖ ${msg}\n`));
  o.failed = true;
  return { ok: false };
}

function refuseStatus(o: Out, json: boolean | undefined, taskId: string, status: string): Gate {
  const msg = `[GATEKEEPER REJECTED] Task '${taskId}' has status '${status}'. `
    + "Only tasks verified and marked 'completed' may be merged. (Use --force to override)";
  if (json) return refuse(o, json, msg, { status });
  o.err(pc.red(`\n✖ ${msg}`));
  o.log(pc.yellow(`Complete task verification first with:\n  nativ task complete ${taskId}\n`));
  o.failed = true;
  return { ok: false };
}

function refuseDrift(o: Out, json: boolean | undefined, taskId: string, drift: DriftGate): Gate {
  const msg = `[GATEKEEPER REJECTED] Task '${taskId}' has ${drift.blocking.length} contract drift issue(s) `
    + 'set to block. Fix the code or propose a contract change. (Use --force to override)';
  if (json) return refuse(o, json, msg, { contractDrift: drift.blocking });
  o.err(pc.red(`\n✖ ${msg}`));
  for (const line of formatDriftGate(drift)) o.err(line);
  o.failed = true;
  return { ok: false };
}

// The safe-merge checks in order: the plan and the task's status, a clean record, the breaker, then drift.
function gatekeeper(o: Out, rootDir: string, taskId: string, json?: boolean): Gate {
  const plan = loadPlan(rootDir);
  if (!plan) {
    return refuse(o, json, '[GATEKEEPER REJECTED] nativ cannot read the plan, so it cannot check the status '
      + `of '${taskId}' or its check record. Fix the plan, or merge with --force. (Use --force to override)`);
  }
  const foundTask = taskIn(plan, taskId);
  if (foundTask && foundTask.status !== 'completed') return refuseStatus(o, json, taskId, foundTask.status);
  const changed = foundTask ? changedAfterCheck(rootDir, foundTask) : null;
  if (changed) return refuse(o, json, changed);
  const breaker = CircuitBreaker.getStatus(rootDir, taskId);
  if (breaker.tripped) {
    const msg = `[GATEKEEPER REJECTED] Task '${taskId}' has a tripped Circuit Breaker in the Contract Governor. `
      + 'Active escalation must be resolved before merging.';
    return refuse(o, json, msg, { circuitBreaker: breaker });
  }
  const drift = driftGateFor(rootDir, taskId, foundTask?.targetFiles);
  if (drift && drift.blocking.length > 0) return refuseDrift(o, json, taskId, drift);
  if (drift?.warnings.length && !json) for (const line of formatDriftGate(drift)) o.log(pc.yellow(line));
  return { ok: true, drift };
}

function bypassGate(o: Out, json?: boolean): Gate {
  if (!json) o.log(pc.yellow('⚠ Safe Merge Gatekeeper bypassed via --force.'));
  return { ok: true, drift: null };
}

// The text lines of a merge that went through, in the order they happened.
function logMerged(o: Out, worktreeDir: string, branch: string, outcome: MergedOutcome): void {
  if (outcome.committedPendingWork) {
    const short = outcome.pendingCommit?.slice(0, 7);
    o.log(pc.yellow(`  ✔ Committed uncommitted agent work on ${branch} before merging (${short})`));
  }
  if (outcome.combined) {
    const { commit, checks } = outcome.combined;
    o.log(pc.green(`  ✔ Checked the combined result on ${commit.slice(0, 7)}: ${checks.length} check(s) passed`));
  }
  o.log(pc.green(`  ✔ Merged branch ${pc.bold(branch)} into current branch`));
  o.log(outcome.cleanedUp
    ? pc.dim(`  ✔ Removed ${worktreeDir} and branch ${branch}`)
    : pc.yellow(`  ⚠ ${outcome.message}`));
}

function mergedResult(
  taskId: string, branch: string, outcome: MergedOutcome, drift: DriftGate | null,
): WorktreeMergeResult {
  return {
    success: true,
    taskId,
    branch,
    merged: true,
    committedPendingWork: outcome.committedPendingWork,
    ...(drift?.warnings.length ? { contractDrift: drift.warnings } : {}),
    ...(outcome.combined ? { combined: outcome.combined } : {}),
    message: outcome.cleanedUp ? `Task [${taskId}] worktree cleanly merged` : outcome.message,
  };
}

// A clash prints its message and the last lines of the failing check's output.
function reportClash(o: Out, clash: ClashOutcome, json?: boolean): WorktreeOutcome<null> {
  if (json) {
    const failure = { success: false, error: clash.message, clash: clash.clash, command: clash.command };
    o.log(JSON.stringify(failure, null, 2));
  } else {
    o.err(pc.red(`\n✖ ${clash.message}`));
    for (const line of clash.output) o.log(line);
  }
  o.failed = true;
  return o.done(null);
}

function reportMergeError(o: Out, err: unknown, json?: boolean): void {
  const msg = `Failed to merge worktree: ${(err as Error).message}`;
  const workPreserved = err instanceof WorktreeMergeError ? err.workPreserved : undefined;
  if (json) {
    const failure = { success: false, error: msg, ...(workPreserved !== undefined ? { workPreserved } : {}) };
    o.log(JSON.stringify(failure, null, 2));
  } else {
    o.err(pc.red(`\n✖ ${msg}\n`));
  }
  o.failed = true;
}

async function mergeAndReport(
  o: Out, rootDir: string, taskId: string, options: WorktreeMergeOptions, drift: DriftGate | null,
): Promise<WorktreeOutcome<WorktreeMergeResult | null>> {
  const branch = `agent/task-${taskId}`;
  try {
    if (!options.json) o.log(pc.cyan(`\n🔀 Merging worktree for Task [${taskId}]...`));
    const outcome = await mergeChecked(rootDir, taskId, { force: options.force, progress: options.progress });
    if ('clash' in outcome) return reportClash(o, outcome, options.json);
    if (!options.json) logMerged(o, worktreeDirFor(resolveState(rootDir), taskId), branch, outcome);
    const result = mergedResult(taskId, branch, outcome, drift);
    if (options.json) o.log(JSON.stringify(result, null, 2));
    else o.log(pc.bold(pc.green(`\n✔ Task [${taskId}] worktree cleanly merged!\n`)));
    return o.done(result);
  } catch (err) {
    reportMergeError(o, err, options.json);
    return o.done(null);
  }
}

async function gateAndMerge(
  o: Out, rootDir: string, taskId: string, options: WorktreeMergeOptions,
): Promise<WorktreeOutcome<WorktreeMergeResult | null>> {
  // The gate reads the plan only after the wait for the merge lock, so it sees the last merge.
  const gate = options.force ? bypassGate(o, options.json) : gatekeeper(o, rootDir, taskId, options.json);
  if (!gate.ok) return o.done(null);
  return mergeAndReport(o, rootDir, taskId, options, gate.drift);
}

export async function worktreeMerge(
  taskId: string,
  targetDirArg?: string,
  options: WorktreeMergeOptions = {}
): Promise<WorktreeOutcome<WorktreeMergeResult | null>> {
  const o = new Out();
  const rootDir = resolveProjectRoot(targetDirArg);

  if (!isGitRepo(rootDir)) {
    const msg = `Not a git repository: ${rootDir}`;
    if (options.json) {
      o.log(JSON.stringify({ success: false, error: msg }, null, 2));
    } else {
      o.err(pc.red(`\n✖ ${msg}\n`));
    }
    o.failed = true;
    return o.done(null);
  }

  if (!taskId.trim()) {
    checkTaskId(o, rootDir, taskId, options.json);
    return o.done(null);
  }
  if (!options.force && !checkTaskId(o, rootDir, taskId, options.json)) return o.done(null);

  try {
    return await withMergeLock(rootDir, () => gateAndMerge(o, rootDir, taskId, options));
  } catch (err) {
    reportMergeError(o, err, options.json);
    return o.done(null);
  }
}
