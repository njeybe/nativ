// Checks the merge of a task's branch with the receiving branch in a temporary checkout, before anything moves.
import fs from 'node:fs';
import path from 'node:path';
import type { MasterPlan, MasterPlanTask } from '../modules/state/index.js';
import {
  execText, linkWorktreeAiDirectory, linkWorktreeDir, resolveState, runSync, safeUnlinkWorktreeAiDirectory,
} from '../modules/state/index.js';
import { loadSettings, loadVerifySettings } from '../modules/settings/index.js';
import {
  disposeTree, isTimeout, loadVerifyPhases, mergedSince, runTaskVerification,
  type MergeCheck, type MergeRecord, type VerificationResult,
} from '../modules/gate/index.js';
import { planStore } from '../modules/plan/index.js';
import { WorktreeMergeError } from '../core/worktree-merge.js';

/** The task being merged, and the two commits the merge goes between. */
export interface CombinedRequest {
  task: MasterPlanTask;
  /** The commit the task's worktree started from. */
  base: string;
  /** The receiving branch's commit before the merge. */
  target: string;
  /** The receiving checkout, such as a milestone worktree; the project root when not given. */
  intoDir?: string;
}

/** Told before each check: its command, and how many merged tasks the combined result holds. */
export type CheckProgress = (command: string, merged: number) => void;

export type FreshSide = 'agent branch' | 'receiving branch';

interface FailureFields {
  ok: false;
  command: string;
  checks: MergeCheck[];
  commit: string;
  result: VerificationResult;
}

export type CombinedFailure = (FailureFields & { kind: 'timeout' })
  | (FailureFields & { kind: 'not_a_clash'; freshOn: FreshSide })
  | (FailureFields & {
    kind: 'clash';
    /** The merged task, or `other changes on <branch>`, that the merge clashed with. */
    clash: string;
  });

export type CombinedOutcome = { ok: true; commit: string; checks: MergeCheck[] } | CombinedFailure;

type CheckKind = 'phases' | 'own' | 'project' | 'merged';

interface CheckSpec {
  kind: CheckKind;
  command: string;
  /** The merging task for 'own', the merged task for 'merged'. */
  taskId?: string;
  verifyTimeoutMs?: number;
}

interface Failed {
  spec: CheckSpec;
  result: VerificationResult;
  commit: string;
  checks: MergeCheck[];
}

interface CombinedRun {
  commit: string;
  checks: MergeCheck[];
  failed?: { spec: CheckSpec; result: VerificationResult };
}

const LIST_BUFFER = 64 * 1024 * 1024;
const PHASES_LABEL = 'verify phases';
const branchOf = (taskId: string): string => `agent/task-${taskId}`;
const labelOf = (spec: CheckSpec): string => (spec.kind === 'phases' ? PHASES_LABEL : spec.command);
const freshSide = (spec: CheckSpec): FreshSide => (spec.kind === 'own' ? 'agent branch' : 'receiving branch');
const receivingOf = (rootDir: string, req: CombinedRequest): string => req.intoDir ?? rootDir;

// A failing phase names its own command; every other check names its command.
const shownCommand = (f: Failed): string => (f.spec.kind === 'phases' ? f.result.command : f.spec.command);

function gitRun(cwd: string, args: string[]) {
  return runSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: LIST_BUFFER });
}

/** The receiving branch's name, or null when HEAD is detached. */
function receivingBranch(rootDir: string): string | null {
  const res = gitRun(rootDir, ['symbolic-ref', '--short', '-q', 'HEAD']);
  if (res.status === 1) return null;
  if (res.status !== 0) throw new Error(`Could not read the receiving branch: ${res.stderr ?? ''}`);
  return res.stdout.trim();
}

function mergeMessage(into: string, branch: string): string {
  const name = receivingBranch(into);
  return name ? `Merge branch '${branch}' into ${name}` : `Merge branch '${branch}'`;
}

// One folder per merge, named after its task; the caller holds the merge lock, so none overlap.
function treeDirFor(rootDir: string, branch: string): string {
  const name = branch.replace(/^agent\/task-/, '').replace(/[^\w.-]/g, '-');
  return path.join(resolveState(rootDir).worktreesDir, `merge-${name}`);
}

function linkNames(dir: string): string[] {
  return fs.readdirSync(dir).filter((name) => fs.lstatSync(path.join(dir, name)).isSymbolicLink());
}

// A folder a crash left at this path is removed before a new checkout goes there.
async function clearLeftover(rootDir: string, dir: string): Promise<void> {
  if (!fs.existsSync(dir)) return;
  safeUnlinkWorktreeAiDirectory(dir);
  await disposeTree(rootDir, dir, linkNames(dir));
}

// The project folders a check needs, linked in; .ai is linked only in the legacy layout.
function linkInputs(dir: string, rootDir: string): void {
  if (resolveState(rootDir).mode === 'legacy') linkWorktreeAiDirectory(dir, rootDir);
  const names = new Set(['node_modules', ...loadVerifySettings(rootDir).verifyLinks]);
  for (const name of names) linkWorktreeDir(dir, rootDir, name);
}

// A detached checkout of `commitish` at `dir`. Every link in it is removed with it, in every case.
async function withTree<T>(
  rootDir: string, dir: string, commitish: string, fn: (dir: string) => Promise<T>,
): Promise<T> {
  await clearLeftover(rootDir, dir);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  try {
    execText('git', ['worktree', 'add', '--detach', dir, commitish], { cwd: rootDir });
    return await fn(dir);
  } finally {
    // The .ai link goes first, so the removal can never reach the project's real folder.
    safeUnlinkWorktreeAiDirectory(dir);
    await disposeTree(rootDir, dir, fs.existsSync(dir) ? linkNames(dir) : []);
  }
}

function mergeBranch(dir: string, branch: string, message: string): void {
  const merge = gitRun(dir, ['merge', branch, '--no-edit', '-m', message]);
  if (merge.status === 0) return;
  const out = `${merge.stdout ?? ''}${merge.stderr ?? ''}`.trim();
  if (gitRun(dir, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD']).status === 0) {
    execText('git', ['merge', '--abort'], { cwd: dir });
  }
  const conflict = /CONFLICT|Automatic merge failed/i.test(out);
  const kind = conflict ? 'Merge conflict' : 'Merge failed';
  throw new WorktreeMergeError(`${kind}; the worktree and ${branch} were kept with all work committed. ${out}`, true);
}

/** Runs `fn` with the merged commit in a checkout of `from` plus `branch`; a conflict throws WorktreeMergeError. */
export async function withCombined<T>(
  rootDir: string,
  from: string,
  branch: string,
  message: string,
  fn: (dir: string, commit: string) => Promise<T>,
): Promise<T> {
  return withTree(rootDir, treeDirFor(rootDir, branch), from, async (dir) => {
    mergeBranch(dir, branch, message);
    // Linked after the merge, so the merge only ever sees what the branch itself tracks.
    linkInputs(dir, rootDir);
    const commit = execText('git', ['rev-parse', 'HEAD'], { cwd: dir }).trim();
    return fn(dir, commit);
  });
}

function isSkipped(command: string): boolean {
  const text = command.toLowerCase();
  return !text || text === 'none' || text === 'skip';
}

// Each command runs once: the first owner in the list keeps it.
function uniqueChecks(specs: CheckSpec[]): CheckSpec[] {
  const seen = new Set<string>();
  const kept: CheckSpec[] = [];
  for (const spec of specs) {
    const command = spec.command.trim();
    if (isSkipped(command) || seen.has(command)) continue;
    seen.add(command);
    kept.push({ ...spec, command });
  }
  return kept;
}

// A merged task's check comes from its live plan entry; an archived task keeps the one in its record.
function mergedCheck(plan: MasterPlan | null, record: MergeRecord): CheckSpec | null {
  const live = plan?.milestones.flatMap((m) => m.tasks).find((t) => t.id === record.taskId);
  if (!live) {
    return { kind: 'merged', taskId: record.taskId, command: record.command, verifyTimeoutMs: record.verifyTimeoutMs };
  }
  if (live.status !== 'completed') return null;
  return {
    kind: 'merged', taskId: record.taskId, command: live.verificationCommand, verifyTimeoutMs: live.verifyTimeoutMs,
  };
}

function checkList(rootDir: string, task: MasterPlanTask, merged: MergeRecord[]): CheckSpec[] {
  const plan = planStore.readPlan(rootDir);
  const own: CheckSpec = {
    kind: 'own', command: task.verificationCommand, taskId: task.id, verifyTimeoutMs: task.verifyTimeoutMs,
  };
  const project = loadSettings(rootDir).checks.project.map((command): CheckSpec => ({ kind: 'project', command }));
  const mergedSpecs = merged.map((record) => mergedCheck(plan, record)).filter((s): s is CheckSpec => s !== null);
  const shared = uniqueChecks([own, ...project, ...mergedSpecs]);
  const phases = loadVerifyPhases(rootDir);
  // A broken phases config fails the check here, rather than passing as if no phases were set.
  const runsPhases = phases.phases.length > 0 || phases.error !== undefined;
  return runsPhases ? [{ kind: 'phases', command: 'none' }, ...shared] : shared;
}

// The shared phases run only in the 'phases' check; every other check skips them.
async function runCheck(
  dir: string, rootDir: string, spec: CheckSpec, task: MasterPlanTask,
): Promise<VerificationResult> {
  const checkTask: MasterPlanTask = {
    ...task, id: spec.taskId ?? task.id, verificationCommand: spec.command, verifyTimeoutMs: spec.verifyTimeoutMs,
    targetFiles: [], acceptanceMap: undefined, refactor: undefined,
  };
  const phases = spec.kind === 'phases' ? {} : { phases: { reports: [] } };
  return runTaskVerification(checkTask, { cwd: dir, configDir: rootDir, ...phases });
}

function recordOf(spec: CheckSpec, ok: boolean): MergeCheck {
  const command = labelOf(spec);
  return spec.taskId ? { command, taskId: spec.taskId, ok } : { command, ok };
}

// Runs the checks in order, announces each one, and stops at the first failure.
async function runAll(
  dir: string, rootDir: string, task: MasterPlanTask, specs: CheckSpec[], commit: string,
  announce: (command: string) => void,
): Promise<CombinedRun> {
  const checks: MergeCheck[] = [];
  for (const spec of specs) {
    announce(labelOf(spec));
    const result = await runCheck(dir, rootDir, spec, task);
    checks.push(recordOf(spec, result.success));
    if (!result.success) return { commit, checks, failed: { spec, result } };
  }
  return { commit, checks };
}

function branchTip(rootDir: string, branch: string): string {
  return execText('git', ['rev-parse', '--verify', `refs/heads/${branch}`], { cwd: rootDir }).trim();
}

// True when the check also fails with the other side left out: the task's own check on its branch,
// any other check on the receiving branch.
async function failsAlone(rootDir: string, req: CombinedRequest, spec: CheckSpec): Promise<boolean> {
  const branch = branchOf(req.task.id);
  const from = spec.kind === 'own' ? branchTip(rootDir, branch) : req.target;
  return withTree(rootDir, treeDirFor(rootDir, branch), from, async (dir) => {
    linkInputs(dir, rootDir);
    const result = await runCheck(dir, rootDir, spec, req.task);
    return !result.success;
  });
}

// A probe whose merge conflicts counts as failed.
async function probeFails(rootDir: string, req: CombinedRequest, commit: string, spec: CheckSpec): Promise<boolean> {
  const branch = branchOf(req.task.id);
  try {
    const message = mergeMessage(receivingOf(rootDir, req), branch);
    return await withCombined(rootDir, commit, branch, message, async (dir) => {
      const result = await runCheck(dir, rootDir, spec, req.task);
      return !result.success;
    });
  } catch (err) {
    if (err instanceof WorktreeMergeError) return true;
    throw err;
  }
}

// Binary search over the merged commits, oldest first: the first one whose merge fails names its task.
async function findClash(
  rootDir: string, req: CombinedRequest, merged: MergeRecord[], spec: CheckSpec,
): Promise<string> {
  if (merged.length === 1 && merged[0].commit === req.target) return merged[0].taskId;
  let lo = 0;
  // merged.length stands for the receiving branch itself, which already failed.
  let hi = merged.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (await probeFails(rootDir, req, merged[mid].commit, spec)) hi = mid;
    else lo = mid + 1;
  }
  if (lo < merged.length) return merged[lo].taskId;
  const name = receivingBranch(receivingOf(rootDir, req));
  return `other changes on ${name ?? 'a detached HEAD'}`;
}

// Only a merged task's own check blames that task outright; any other failure needs the search.
async function explain(
  rootDir: string, req: CombinedRequest, merged: MergeRecord[], f: Failed,
): Promise<CombinedFailure> {
  const base = { ok: false as const, command: shownCommand(f), checks: f.checks, commit: f.commit, result: f.result };
  if (isTimeout(f.result.error)) return { ...base, kind: 'timeout' };
  if (await failsAlone(rootDir, req, f.spec)) return { ...base, kind: 'not_a_clash', freshOn: freshSide(f.spec) };
  if (f.spec.kind === 'merged' && f.spec.taskId) return { ...base, kind: 'clash', clash: f.spec.taskId };
  return { ...base, kind: 'clash', clash: await findClash(rootDir, req, merged, f.spec) };
}

/**
 * Merges the task's branch into the receiving branch in a temporary checkout and runs every check
 * there. Nothing moves: the caller merges the checked commit only when this passes. `progress` is
 * told before each check.
 */
export async function checkCombined(
  rootDir: string, req: CombinedRequest, progress?: CheckProgress,
): Promise<CombinedOutcome> {
  const branch = branchOf(req.task.id);
  const merged = mergedSince(rootDir, req.base, req.target);
  const specs = checkList(rootDir, req.task, merged);
  const message = mergeMessage(receivingOf(rootDir, req), branch);
  const announce = (command: string): void => progress?.(command, merged.length);
  const run = await withCombined(rootDir, req.target, branch, message, (dir, commit) =>
    runAll(dir, rootDir, req.task, specs, commit, announce));
  if (!run.failed) return { ok: true, commit: run.commit, checks: run.checks };
  return explain(rootDir, req, merged, { ...run.failed, commit: run.commit, checks: run.checks });
}
