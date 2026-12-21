import fs from 'node:fs';
import path from 'node:path';
import pc from 'picocolors';
import type { MasterPlanTask } from '../modules/state/index.js';
import { resolveGitHead, resolveProjectRoot, resolveState, statePath, worktreeDirFor } from '../modules/state/index.js';
import { listJobs, treeFingerprint } from '../modules/gate/index.js';
import { CircuitBreaker } from '../modules/contracts/index.js';
import { mergeAgentWorktree, WorktreeMergeError } from '../core/worktree-merge.js';
import { formatDriftGate, mergeDriftGate, type DriftGate, type DriftIssue } from '../modules/guards/index.js';
import { Out, checkTaskId, isGitRepo, loadPlan, type WorktreeOutcome } from './worktree-actions.js';

export interface WorktreeMergeOptions {
  force?: boolean;
  json?: boolean;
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
}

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

  // ─── Safe Merge Gatekeeper ─────────────────────────────────────────────────
  let drift: DriftGate | null = null;
  if (!options.force) {
    // Check 1: Verify task status in master_plan.json
    const plan = loadPlan(rootDir);
    let foundTask: MasterPlanTask | null = null;
    if (!plan) {
      const msg = '[GATEKEEPER REJECTED] nativ cannot read the plan, so it cannot check the status '
        + `of '${taskId}' or its check record. Fix the plan, or merge with --force. (Use --force to override)`;
      if (options.json) {
        o.log(JSON.stringify({ success: false, error: msg }, null, 2));
      } else {
        o.err(pc.red(`\n✖ ${msg}\n`));
      }
      o.failed = true;
      return o.done(null);
    }
    for (const m of plan.milestones) {
      const t = m.tasks.find((task) => task.id === taskId);
      if (t) {
        foundTask = t;
        break;
      }
    }

    if (foundTask && foundTask.status !== 'completed') {
      const msg = `[GATEKEEPER REJECTED] Task '${taskId}' has status '${foundTask.status}'. `
        + "Only tasks verified and marked 'completed' may be merged. (Use --force to override)";
      if (options.json) {
        o.log(JSON.stringify({ success: false, error: msg, status: foundTask.status }, null, 2));
      } else {
        o.err(pc.red(`\n✖ ${msg}`));
        o.log(pc.yellow(`Complete task verification first with:\n  nativ task complete ${taskId}\n`));
      }
      o.failed = true;
      return o.done(null);
    }

    const changed = foundTask ? changedAfterCheck(rootDir, foundTask) : null;
    if (changed) {
      if (options.json) {
        o.log(JSON.stringify({ success: false, error: changed }, null, 2));
      } else {
        o.err(pc.red(`\n✖ ${changed}\n`));
      }
      o.failed = true;
      return o.done(null);
    }

    // Check 2: Verify Governor Circuit Breaker is not tripped
    const breaker = CircuitBreaker.getStatus(rootDir, taskId);
    if (breaker.tripped) {
      const msg = `[GATEKEEPER REJECTED] Task '${taskId}' has a tripped Circuit Breaker in the Contract Governor. `
        + 'Active escalation must be resolved before merging.';
      if (options.json) {
        o.log(JSON.stringify({ success: false, error: msg, circuitBreaker: breaker }, null, 2));
      } else {
        o.err(pc.red(`\n✖ ${msg}\n`));
      }
      o.failed = true;
      return o.done(null);
    }

    // Check 3: API and UI contract drift in the files the branch changed (contractDrift settings)
    drift = driftGateFor(rootDir, taskId, foundTask?.targetFiles);
    if (drift && drift.blocking.length > 0) {
      const msg = `[GATEKEEPER REJECTED] Task '${taskId}' has ${drift.blocking.length} contract drift issue(s) `
        + 'set to block. Fix the code or propose a contract change. (Use --force to override)';
      if (options.json) {
        o.log(JSON.stringify({ success: false, error: msg, contractDrift: drift.blocking }, null, 2));
      } else {
        o.err(pc.red(`\n✖ ${msg}`));
        for (const line of formatDriftGate(drift)) o.err(line);
      }
      o.failed = true;
      return o.done(null);
    }
    if (drift?.warnings.length && !options.json) {
      for (const line of formatDriftGate(drift)) o.log(pc.yellow(line));
    }
  } else if (!options.json) {
    o.log(pc.yellow(`⚠ Safe Merge Gatekeeper bypassed via --force.`));
  }

  const worktreeDir = worktreeDirFor(resolveState(rootDir), taskId);
  const branchName = `agent/task-${taskId}`;

  try {
    if (!options.json) {
      o.log(pc.cyan(`\n🔀 Merging worktree for Task [${taskId}]...`));
    }

    // Commits any uncommitted agent work, merges, and only then removes the worktree and branch.
    const outcome = mergeAgentWorktree(rootDir, taskId);
    if (!options.json) {
      if (outcome.committedPendingWork) {
        const short = outcome.pendingCommit?.slice(0, 7);
        o.log(pc.yellow(`  ✔ Committed uncommitted agent work on ${branchName} before merging (${short})`));
      }
      o.log(pc.green(`  ✔ Merged branch ${pc.bold(branchName)} into current branch`));
      o.log(outcome.cleanedUp
        ? pc.dim(`  ✔ Removed ${worktreeDir} and branch ${branchName}`)
        : pc.yellow(`  ⚠ ${outcome.message}`));
    }

    const result: WorktreeMergeResult = {
      success: true,
      taskId,
      branch: branchName,
      merged: true,
      committedPendingWork: outcome.committedPendingWork,
      ...(drift?.warnings.length ? { contractDrift: drift.warnings } : {}),
      message: outcome.cleanedUp ? `Task [${taskId}] worktree cleanly merged` : outcome.message,
    };

    if (options.json) {
      o.log(JSON.stringify(result, null, 2));
    } else {
      o.log(pc.bold(pc.green(`\n✔ Task [${taskId}] worktree cleanly merged!\n`)));
    }

    return o.done(result);
  } catch (err: any) {
    const msg = `Failed to merge worktree: ${err.message}`;
    const workPreserved = err instanceof WorktreeMergeError ? err.workPreserved : undefined;
    if (options.json) {
      const failure = { success: false, error: msg, ...(workPreserved !== undefined ? { workPreserved } : {}) };
      o.log(JSON.stringify(failure, null, 2));
    } else {
      o.err(pc.red(`\n✖ ${msg}\n`));
    }
    o.failed = true;
    return o.done(null);
  }
}
