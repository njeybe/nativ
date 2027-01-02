import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { CircuitBreaker } from '../../governor/index.js';
import { runWorktreeRemove, type WorktreeInfo } from '../../commands/worktree.js';
import type { MasterPlanTask } from '../../scanner/types.js';
import { HttpError } from '../http-utils.js';
import { parseTaskId, planMilestones, readPlan } from '../plan-utils.js';
import { loadSettings } from '../../core/settings/load.js';
import { shrinkMergedTask } from '../../modules/app/index.js';
import { worktreeMerge } from '../../modules/execution/index.js';
import { diffWithoutFiles } from '../../modules/insights/index.js';
import { withoutBookkeeping } from '../../modules/state/index.js';
import type { ActivityFeed } from '../activity-feed.js';
import { jsonErrorMessage, runCaptured, truncateOutput } from '../cli-runner.js';

export interface PipelineWorktree extends WorktreeInfo {
  taskStatus: MasterPlanTask['status'] | null;
  mergeEligible: boolean;
  mergeBlockedReason: string | null;
  removeBlockedReason: string | null;
  agent: string | null;
  provider: string | null;
  model: string | null;
  filesChanged: number;
  aheadOfDev: number;
  baseBranch: string;
  gitError: string | null;
  state: 'working' | 'checking' | 'ready';
}

async function countChanged(cwd: string): Promise<number> {
  const out = await git(cwd, ['status', '--porcelain', '--untracked-files=all']);
  return out.split('\n').filter(Boolean).length;
}

export const DETACHED_BASE = 'detached HEAD';

/** The main checkout's current branch: where worktree merges go. Throws on a detached HEAD. */
async function baseBranchOf(root: string): Promise<string> {
  const out = await git(root, ['symbolic-ref', '--short', 'HEAD']).catch(() => {
    throw new Error(`the main checkout is on a detached HEAD, so there is no base branch`);
  });
  return out.trim();
}

async function countAhead(cwd: string, base: string): Promise<number> {
  const out = await git(cwd, ['rev-list', '--count', `${base}..HEAD`]);
  return Number.parseInt(out.trim(), 10) || 0;
}

interface GitCounts {
  filesChanged: number;
  aheadOfDev: number;
  error: string | null;
}

// A git failure is reported in `error` so the UI can show it, not hidden as 0.
async function gitCounts(cwd: string, base: string | null): Promise<GitCounts> {
  const errors: string[] = [];
  const count = async (read: (dir: string) => Promise<number>): Promise<number> => {
    try {
      return await read(cwd);
    } catch (err) {
      errors.push(`git failed: ${(err as Error).message}`);
      return 0;
    }
  };
  const filesChanged = await count(countChanged);
  const aheadOfDev = base === null ? 0 : await count((dir) => countAhead(dir, base));
  return { filesChanged, aheadOfDev, error: errors.length ? errors.join('; ') : null };
}

function stateOf(taskStatus: string | null, checking: boolean): PipelineWorktree['state'] {
  if (taskStatus === 'completed') return 'ready';
  return checking ? 'checking' : 'working';
}

export function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, timeout: 10_000, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout) =>
      err ? reject(err) : resolve(stdout),
    );
  });
}

/** `git diff --no-index` exits 1 when the inputs differ, so stdout is also read from that "error". */
export function gitNoIndexDiff(cwd: string, file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      ['diff', '--no-index', '--', '/dev/null', file],
      { cwd, timeout: 10_000, windowsHide: true, maxBuffer: 1024 * 1024 },
      (err, stdout) => (!err || (err as { code?: unknown }).code === 1 ? resolve(String(stdout)) : reject(err)),
    );
  });
}

/** Async twin of `nativ worktree list --json` (which blocks on execSync and prints to the console). */
export async function listGitWorktrees(root: string): Promise<WorktreeInfo[]> {
  let raw: string;
  try {
    raw = await git(root, ['worktree', 'list', '--porcelain']);
  } catch {
    return []; // Not a git repository, or git is unavailable.
  }

  const worktrees: WorktreeInfo[] = [];
  for (const block of raw.trim().split(/\r?\n\r?\n/)) {
    let wtPath = '';
    let head = '';
    let branch = '';
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('worktree ')) wtPath = line.slice(9).trim();
      else if (line.startsWith('HEAD ')) head = line.slice(5).trim();
      else if (line.startsWith('branch ')) branch = line.slice(7).trim().replace(/^refs\/heads\//, '');
    }
    if (!wtPath) continue;
    worktrees.push({
      path: wtPath,
      head,
      branch: branch || 'detached',
      isAgentWorktree: wtPath.includes('.worktrees') || branch.startsWith('agent/task-'),
      taskId: /^agent\/task-(.+)$/.exec(branch)?.[1],
    });
  }
  return worktrees;
}

/**
 * GET /api/pipeline/worktrees. Merge eligibility mirrors the `nativ worktree merge` gatekeeper (task completed,
 * circuit breaker not tripped), and additionally requires the task to be declared in the plan.
 */
export async function describeWorktrees(root: string, feed?: ActivityFeed): Promise<PipelineWorktree[]> {
  const tasks = planMilestones(readPlan(root)).flatMap((m) => m.tasks);
  const statusById = new Map(tasks.map((t) => [t.id, t.status] as const));
  const agentById = new Map(tasks.map((t) => [t.id, t.assignedSubagent as string] as const));
  const roles = loadSettings(root).roles as Record<string, { provider: string; model: string | null } | undefined>;
  const checkers = new Set(
    (feed?.snapshot().lanes ?? [])
      .filter((l) => l.role === 'verifier' && l.status === 'active' && l.task)
      .map((l) => l.task!.id),
  );
  let base: string | null = null;
  let baseError: string | null = null;
  try {
    base = await baseBranchOf(root);
  } catch (err) {
    baseError = (err as Error).message;
  }
  return Promise.all((await listGitWorktrees(root)).map(async (wt) => {
    const taskStatus = (wt.taskId && statusById.get(wt.taskId)) || null;
    let mergeBlockedReason: string | null = null;
    if (!wt.isAgentWorktree || !wt.taskId) mergeBlockedReason = 'Not an agent task worktree';
    else if (!taskStatus) mergeBlockedReason = `Task "${wt.taskId}" is not declared in .ai/master_plan.json`;
    else if (taskStatus !== 'completed') mergeBlockedReason = `Task status is '${taskStatus}'; only completed tasks may be merged`;
    else if (CircuitBreaker.getStatus(root, wt.taskId).tripped) mergeBlockedReason = 'Circuit breaker is tripped; resolve the escalation before merging';
    const removeBlockedReason = taskStatus === 'in_progress' ? 'An agent is still working in this worktree.' : null;
    const agent = (wt.taskId && agentById.get(wt.taskId)) || null;
    const setting = agent ? roles[agent] : undefined;
    const counts = await gitCounts(wt.path, base);
    return {
      ...wt, taskStatus, mergeEligible: mergeBlockedReason === null, mergeBlockedReason, removeBlockedReason,
      agent, provider: setting?.provider ?? null, model: setting?.model ?? null,
      filesChanged: counts.filesChanged, aheadOfDev: counts.aheadOfDev, baseBranch: base ?? DETACHED_BASE,
      gitError: [baseError, counts.error].filter(Boolean).join('; ') || null,
      state: stateOf(taskStatus, checkers.has(wt.taskId ?? '')),
    };
  }));
}

/** POST /api/pipeline/worktrees/action: `nativ worktree merge|remove`, never forced past the merge gatekeeper. */
export async function handleWorktreeAction(root: string, body: Record<string, unknown>) {
  const { action } = body;
  if (action !== 'merge' && action !== 'remove') throw new HttpError(400, 'VALIDATION_ERROR', '"action" must be one of: merge, remove');
  const taskId = parseTaskId(body.taskId);

  const worktree = (await describeWorktrees(root)).find((wt) => wt.isAgentWorktree && wt.taskId === taskId);
  if (!worktree) throw new HttpError(400, 'WORKTREE_NOT_FOUND', `No agent worktree found for task "${taskId}"`);
  if (action === 'merge' && !worktree.mergeEligible) {
    throw new HttpError(400, 'MERGE_REJECTED', worktree.mergeBlockedReason ?? 'Merge rejected by the gatekeeper');
  }
  if (action === 'remove' && worktree.removeBlockedReason) {
    throw new HttpError(400, 'REMOVE_REJECTED', worktree.removeBlockedReason);
  }

  if (action === 'merge') return mergeWorktree(root, taskId);

  const { result, failed, output } = await runCaptured<{ message: string } | null>(() =>
    runWorktreeRemove(taskId, root, { json: true }),
  );
  if (failed || !result) throw actionFailure(output, 'Worktree remove failed');
  return { ok: true, message: result.message };
}

// A merge can take minutes, so it skips the queue that other captured runs share. Only its
// shrink prints, so only that part is captured.
async function mergeWorktree(root: string, taskId: string) {
  const { result, failed, lines } = await worktreeMerge(taskId, root, { json: true });
  const output = lines.map((line) => line.text).join('\n').trim();
  if (failed || !result) throw actionFailure(output, 'Worktree merge failed');
  if (result.merged) await runCaptured(() => shrinkMergedTask(root, taskId));
  return { ok: true, message: result.message };
}

// Core's own words from a failed command's JSON error, or the fallback when it printed none.
function actionFailure(output: string, fallback: string) {
  return new HttpError(400, 'WORKTREE_ACTION_FAILED', jsonErrorMessage(output) ?? truncateOutput(output || fallback));
}

/** GET /api/pipeline/worktrees/diff: uncommitted changes and unified diff for an agent worktree. */
export async function handleWorktreeDiff(root: string, searchParams: URLSearchParams) {
  const rawTaskId = searchParams.get('taskId');
  const rawBranch = searchParams.get('branch');
  if (!rawTaskId === !rawBranch) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Send exactly one of "taskId" or "branch"');
  }
  const taskId = rawTaskId ? parseTaskId(rawTaskId) : null;

  // The branch is only compared against the listed worktrees, never used as a path or git arg.
  const listed = await describeWorktrees(root);
  const worktree = taskId
    ? listed.find((wt) => wt.isAgentWorktree && wt.taskId === taskId)
    : listed.find((wt) => wt.branch === rawBranch);
  const label = taskId ? `task "${taskId}"` : `branch "${rawBranch}"`;
  if (!worktree || !fs.existsSync(worktree.path)) {
    throw new HttpError(400, 'WORKTREE_NOT_FOUND', `No worktree found for ${label}`);
  }

  let statusOut: string;
  try {
    // -z keeps paths unquoted and unambiguous; -uall lists the files inside untracked directories.
    statusOut = await git(worktree.path, ['status', '--porcelain', '-z', '--untracked-files=all']);
  } catch {
    throw new HttpError(400, 'WORKTREE_INVALID', `Failed to read git status in the worktree for ${label}`);
  }

  const filesChanged: string[] = [];
  const untracked: string[] = [];
  const entries = statusOut.split('\0');
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.length < 4) continue;
    const xy = entry.slice(0, 2);
    const file = entry.slice(3);
    filesChanged.push(file);
    if (xy === '??') untracked.push(file);
    // Renames and copies carry the original path in the next field.
    if (xy[0] === 'R' || xy[0] === 'C') i++;
  }

  // nativ's own plan, ledger, telemetry and event files are not the task's work.
  const allChanged = filesChanged.splice(0);
  const kept = new Set(withoutBookkeeping(root, allChanged));
  const hidden = new Set(allChanged.filter((f) => !kept.has(f)));
  filesChanged.push(...allChanged.filter((f) => kept.has(f)));
  const untrackedKept = untracked.filter((f) => kept.has(f));

  let diff = '';
  try {
    diff = await git(worktree.path, ['diff', 'HEAD']);
  } catch {
    try {
      diff = await git(worktree.path, ['diff']);
    } catch {
      throw new HttpError(400, 'WORKTREE_INVALID', `Failed to read the diff for ${label}`);
    }
  }
  diff = diffWithoutFiles(diff, hidden);
  // `git diff HEAD` skips untracked files; render them as additions without touching the index.
  for (const file of untrackedKept) {
    try {
      diff += (await gitNoIndexDiff(worktree.path, file)) || `+++ b/${file} (untracked)\n`;
    } catch {
      throw new HttpError(400, 'WORKTREE_INVALID', `Failed to diff untracked file "${file}"`);
    }
  }

  return {
    ok: true,
    taskId: worktree.taskId ?? null,
    branch: worktree.branch,
    hasChanges: filesChanged.length > 0,
    filesChanged,
    bookkeepingHidden: hidden.size,
    diff: diff.trim(),
  };
}
