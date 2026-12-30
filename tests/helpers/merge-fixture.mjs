// Throwaway projects for merge tests: a legacy .ai layout, a git identity and ignored state folders.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { testHome } from './test-home.mjs';
import { addMerge } from '../../dist/modules/gate/index.js';
import { resolveState } from '../../dist/modules/state/index.js';
import { checkCombined } from '../../dist/runner/combined-check.js';
import { runWorktreeCreate } from '../../dist/commands/worktree.js';
import { mergeAgentWorktree, worktreeStart } from '../../dist/core/worktree-merge.js';

export const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
export const branchOf = (taskId) => `agent/task-${taskId}`;
export const worktreesOf = (root) => resolveState(root).worktreesDir;

export function write(root, rel, text) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

// Settings are local, so they are written but never committed; the isolation is none for speed.
export function writeConfig(root, settings) {
  write(root, '.nativ/config.json', JSON.stringify({ verifyIsolation: 'none', ...settings }));
}

export function makeProject(name) {
  const root = fs.mkdtempSync(path.join(testHome, `${name}-`));
  git(root, 'init', '-q');
  git(root, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(root, 'config', 'user.name', 'Test Runner');
  git(root, 'config', 'user.email', 'test@nativ.dev');
  git(root, 'config', 'commit.gpgsign', 'false');
  // Without a trailing slash the rule also hides the .ai link, which is a symlink, not a folder.
  write(root, '.gitignore', '.ai\n.nativ\n.worktrees\n');
  writeConfig(root, {});
  fs.mkdirSync(path.join(root, '.ai'), { recursive: true });
  return root;
}

export function commitAll(dir, message) {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
}

export function makeTask(id, command, extra = {}) {
  return {
    id, title: `Task ${id}`, description: '', assignedSubagent: 'backend', dependencies: [],
    status: 'in_progress', notes: '', targetFiles: [], verificationCommand: command, ...extra,
  };
}

// The plan is local too: it is written by hand, so the tasks are declared the way a project has them.
export function setPlan(root, tasks) {
  const plan = {
    projectName: 'merge-test', overallStatus: 'in_progress', activeMilestoneId: 'm1',
    lastUpdated: new Date().toISOString(),
    milestones: [{ id: 'm1', name: 'Merge', status: 'in_progress', tasks }],
  };
  write(root, '.ai/master_plan.json', JSON.stringify(plan));
}

// A worktree on agent/task-<id>, started from the commit that is HEAD now.
export async function createWorktree(root, taskId) {
  const created = await runWorktreeCreate(taskId, root, { json: true });
  assert.equal(created.success, true, JSON.stringify(created));
  return created.worktreeDir;
}

// Commits the task's files on its own worktree branch.
export async function work(root, taskId, files) {
  const dir = await createWorktree(root, taskId);
  for (const [rel, text] of Object.entries(files)) write(dir, rel, text);
  commitAll(dir, `work of ${taskId}`);
  return dir;
}

export function mergeRecord(taskId, fields) {
  return { at: new Date().toISOString(), taskId, branch: branchOf(taskId), outcome: 'merged', ...fields };
}

// Merges a task into the receiving branch and writes its merge record, as a real merge does.
export function landTask(root, taskId, command, extra = {}) {
  const base = worktreeStart(root, branchOf(taskId));
  const target = git(root, 'rev-parse', 'HEAD');
  mergeAgentWorktree(root, taskId);
  const commit = git(root, 'rev-parse', 'HEAD');
  addMerge(root, mergeRecord(taskId, { base, target, commit, command, ...extra }));
}

// The combined check of a task; the receiving branch defaults to HEAD.
export function check(root, task, target = git(root, 'rev-parse', 'HEAD')) {
  const base = worktreeStart(root, branchOf(task.id));
  return checkCombined(root, { task, base, target });
}

// Nothing moved: HEAD is the same, the folder is clean and no merge checkout is left behind.
export function assertClean(root, head) {
  assert.equal(git(root, 'rev-parse', 'HEAD'), head);
  assert.equal(git(root, 'status', '--porcelain'), '');
  const dir = worktreesOf(root);
  const leftovers = fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.startsWith('merge-')) : [];
  assert.deepEqual(leftovers, []);
  assert.doesNotMatch(git(root, 'worktree', 'list', '--porcelain'), /[\\/]merge-/);
}
