// Throwaway projects for merge tests: a legacy .ai layout, a git identity and ignored state folders.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { testHome } from './test-home.mjs';
import { addMerge } from '../../dist/modules/gate/index.js';
import { resolveState } from '../../dist/modules/state/index.js';
import { planStore } from '../../dist/modules/plan/index.js';
import { checkCombined } from '../../dist/runner/combined-check.js';
import { worktreeMerge } from '../../dist/runner/worktree-merge-action.js';
import { startTask } from '../../dist/app/task-start.js';
import { completeTask } from '../../dist/app/task-complete.js';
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

// A milestone checkout: a branch in its own folder, started from HEAD as a milestone worktree is.
export function openMilestone(root, name) {
  const dir = path.join(testHome, name);
  git(root, 'worktree', 'add', '-q', '-b', name, dir, 'HEAD');
  return dir;
}

// A hand merge of a branch into the checked-out branch, as a person does it: no check runs.
export function handMerge(root, branch) {
  git(root, 'merge', '-q', '--no-edit', branch);
  return git(root, 'rev-parse', 'HEAD');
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

// The combined check of a task; the receiving branch defaults to HEAD, and intoDir is its checkout.
export function check(root, task, target = git(root, 'rev-parse', 'HEAD'), intoDir, progress) {
  const base = worktreeStart(root, branchOf(task.id));
  return checkCombined(root, { task, base, target, intoDir }, progress);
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

export const EXIT_OK = 'process.exit(0);\n';
export const headOf = (root) => git(root, 'rev-parse', 'HEAD');
export const taskOf = (root, taskId) => planStore.findTask(planStore.readPlan(root), taskId).task;

// A check that fails while the file exists.
export const failsWhen = (file) => [
  "import fs from 'node:fs';",
  `if (fs.existsSync(${JSON.stringify(file)})) process.exit(1);`,
  '',
].join('\n');
// A check that passes only while the file holds exactly this text.
export const expectFile = (file, text) => [
  "import fs from 'node:fs';",
  `if (fs.readFileSync(${JSON.stringify(file)}, 'utf8') !== ${JSON.stringify(text)}) process.exit(1);`,
  '',
].join('\n');
// A check that appends a line to a file outside the repository, so a test can count its runs.
export const logScript = (file, text) => [
  "import fs from 'node:fs';",
  `fs.appendFileSync(${JSON.stringify(file)}, ${JSON.stringify(`${text}\n`)});`,
  '',
].join('\n');

// The real start: claims the task as in progress, as `nativ task start` does.
export async function start(root, taskId) {
  const deps = { planCheck: () => null, queueOwnsLoop: () => false };
  const res = await startTask({ taskId, root, skipPlanCheck: true }, deps);
  assert.equal(res.ok, true, JSON.stringify(res));
}

// The real complete, run in the task's worktree with no isolation.
export function complete(root, taskId) {
  return completeTask({ taskId, root, isolation: 'none' });
}

// Creates the worktree, starts the task, writes its files and completes it, as an agent does.
export async function finishTask(root, taskId, files) {
  const dir = await createWorktree(root, taskId);
  await start(root, taskId);
  for (const [rel, text] of Object.entries(files)) write(dir, rel, text);
  const res = await complete(root, taskId);
  assert.equal(res.ok, true, JSON.stringify(res));
  return dir;
}

// The real merge in JSON mode: whether it failed, and the JSON it printed (a result or an error).
export async function merge(root, taskId, options = {}) {
  const outcome = await worktreeMerge(taskId, root, { json: true, ...options });
  return { failed: outcome.failed, body: JSON.parse(outcome.lines.at(-1).text) };
}

// Makes plan saves fail as on a full disk while fn runs; the real writes come back afterwards.
export async function withFullDisk(fn) {
  const real = fs.writeFileSync;
  fs.writeFileSync = function writeFileSync(file, ...rest) {
    const name = path.basename(String(file));
    if (!/^master_plan\.json\..+\.tmp$/.test(name)) return real.call(this, file, ...rest);
    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  };
  try {
    return await fn();
  } finally {
    fs.writeFileSync = real;
  }
}
