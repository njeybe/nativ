// Refuses completion when none of the task's target files changed.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { MasterPlanTask } from '../modules/state/index.js';
import {
  taskChanges, GitChangesError, hashWorkFile, gateLeftoverFiles,
} from '../modules/insights/index.js';
import { CircuitBreaker } from '../modules/gate/index.js';
import { loadEnforcementMode } from '../modules/guards/index.js';
import { LEGACY_DIRS, withoutStateFiles } from '../modules/state/index.js';
import { refused, withoutBookkeeping } from './task-shared.js';
import type { Refused } from './task-shared.js';

const run = promisify(execFile);
const slash = (p: string) => p.replace(/\\/g, '/');

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run('git', args, { cwd, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
  return stdout;
}

async function isGitRepo(dir: string): Promise<boolean> {
  try {
    return (await git(dir, ['rev-parse', '--is-inside-work-tree'])).trim() === 'true';
  } catch {
    return false;
  }
}

/** A target is a file, a folder or a glob; a glob counts by the folder before its first star. */
export function isUnderTarget(file: string, target: string): boolean {
  const t = slash(target).replace(/\/+$/, '');
  const star = t.indexOf('*');
  if (star >= 0) return file.startsWith(t.slice(0, star));
  return file === t || file.startsWith(`${t}/`);
}

/** True when HEAD resolves; false only for a repo with no commits yet. */
async function hasHead(dir: string): Promise<boolean> {
  try {
    await git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']);
    return true;
  } catch (err) {
    // --quiet exits 1 with no output when HEAD does not resolve; anything else is a real failure.
    if ((err as { code?: unknown }).code === 1) return false;
    throw err;
  }
}

/** Paths that differ from HEAD, or staged and untracked paths when there is no HEAD yet. */
async function dirtyPaths(workDir: string): Promise<string[]> {
  const diffArgs = (await hasHead(workDir))
    ? ['diff', '--name-only', '-z', 'HEAD', '--']
    : ['diff', '--name-only', '-z', '--cached', '--'];
  const tracked = await git(workDir, diffArgs);
  const others = await git(workDir, ['ls-files', '--others', '--exclude-standard', '-z']);
  return `${tracked}\0${others}`.split('\0').filter(Boolean).map(slash);
}

/** Drops the node_modules or .ai link nativ makes in a worktree; real folders stay listed. */
function withoutNativLinks(workDir: string, paths: string[]): string[] {
  return paths.filter((p) => {
    if (p !== 'node_modules' && p !== LEGACY_DIRS.state) return true;
    try {
      return !fs.lstatSync(path.join(workDir, p)).isSymbolicLink();
    } catch {
      return true; // nativ-allow-fallback: keep the path listed when it cannot be inspected
    }
  });
}

/** Changed paths against the recorded start commit, or against HEAD when none was recorded. */
async function changedPaths(root: string, taskId: string, workDir: string): Promise<string[]> {
  try {
    const files = (await taskChanges(root, taskId)).files.map((f) => f.path);
    return withoutNativLinks(workDir, files);
  } catch (err) {
    if (!(err instanceof GitChangesError) || err.code !== 'NO_BASELINE') throw err;
  }
  return withoutNativLinks(workDir, await dirtyPaths(workDir));
}

/** Hashes every file that already differs from HEAD (dirty or untracked), minus nativ bookkeeping. */
export async function snapshotDirtyFiles(root: string, workDir: string): Promise<Record<string, string>> {
  if (!(await isGitRepo(workDir))) return {};
  const names = withoutNativLinks(workDir, await dirtyPaths(workDir));
  const files: Record<string, string> = {};
  for (const file of withoutBookkeeping(root, names)) files[file] = hashWorkFile(workDir, file);
  return files;
}

/** Files a gate run wrote or changed: dirty after it, and new or different from before it. */
export function gateOutput(
  before: Record<string, string>, after: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [file, hash] of Object.entries(after)) {
    if (before[file] !== hash) out[file] = hash;
  }
  return out;
}

/** Target files edited in the main checkout while the task works in a worktree. */
async function mainCheckoutEdits(
  root: string, task: MasterPlanTask, targets: string[],
): Promise<string[]> {
  if (!(await isGitRepo(root))) return [];
  const atStart = CircuitBreaker.getStartSnapshot(root, task.id) ?? {};
  const dirty = withoutBookkeeping(root, withoutNativLinks(root, await dirtyPaths(root)));
  return dirty
    .filter((file) => targets.some((t) => isUnderTarget(file, t)))
    .filter((file) => atStart[file] !== hashWorkFile(root, file))
    .sort();
}

export async function checkTaskChange(
  root: string, task: MasterPlanTask, workDir: string,
): Promise<Refused | null> {
  const targets = task.targetFiles ?? [];
  if (targets.length === 0) return null;
  if (!(await isGitRepo(workDir))) return null;
  if (path.resolve(workDir) !== path.resolve(root)) {
    const stray = await mainCheckoutEdits(root, task, targets);
    if (stray.length > 0) {
      const reason = `Task [${task.id}] has edits in the main checkout: ${stray.join(', ')}. ` +
        `Move them into its worktree (${workDir}), revert them in the main checkout, ` +
        'then complete again.';
      return refused('main_checkout_edits', reason);
    }
  }
  const changed = await changedPaths(root, task.id, workDir);
  if (changed.some((file) => targets.some((t) => isUnderTarget(file, t)))) return null;
  const reason = `Task [${task.id}] changed none of its target files (${targets.join(', ')}). ` +
    'Make the change in those files, then complete again.';
  return refused('no_change', reason);
}

/** Refuses in block mode, warns otherwise, when the task's own changes leave its target files. */
export async function checkTaskScope(
  root: string, task: MasterPlanTask, workDir: string,
): Promise<Refused | null> {
  const targets = task.targetFiles ?? [];
  if (targets.length === 0) return null;
  if (!(await isGitRepo(workDir))) return null;
  const changed = withoutStateFiles(root, await changedPaths(root, task.id, workDir));
  const leftovers = gateLeftoverFiles(root, workDir, changed);
  const outside = changed
    .filter((file) => !leftovers.has(file))
    .filter((file) => !targets.some((t) => isUnderTarget(file, t)))
    .sort();
  if (outside.length === 0) return null;
  const list = outside.join(', ');
  if (loadEnforcementMode(root) !== 'block') {
    console.warn(`Warning: task [${task.id}] changed files outside its targetFiles: ${list}`);
    return null;
  }
  const reason = `Task [${task.id}] changed files outside its targetFiles: ${list}. ` +
    `Revert them, or widen the scope with: nativ plan edit ${task.id} --add-files "<paths>".`;
  return refused('out_of_scope', reason);
}
