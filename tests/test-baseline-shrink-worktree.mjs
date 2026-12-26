import { testHome } from './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { baselinePath, loadBaseline, saveBaseline } from '../dist/core/rules/rule-baseline.js';
import { readBaselineHistory } from '../dist/core/rules/baseline-history.js';
import { runProjectRules } from '../dist/core/rules/run-rules.js';
import { completeTask } from '../dist/app/task-complete.js';
import { runWorktreeCreate, runWorktreeMerge } from '../dist/commands/worktree.js';

console.log('--- Baseline shrink through a worktree ---');

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore' });
const taskId = 'task-534';
const file = 'src/services/user.ts';
const rule = {
  id: 'NATIV-ARCH-001', check: 'imports', mode: 'block', files: ['src/'], except: ['src/models/'],
  forbid: ['pg'], reason: 'Only models may import pg.', fix: 'Use the user model.',
};
const violation = "import { Pool } from 'pg';\n";
const clean = 'export const size = 1;\n';
const historyPath = () => path.join(path.dirname(baselinePath(repo)), 'baseline-history.jsonl');

const repo = fs.mkdtempSync(path.join(testHome, 'wt-shrink-'));
git(repo, 'init', '-q');
git(repo, 'config', 'user.email', 't@t.t');
git(repo, 'config', 'user.name', 't');
fs.writeFileSync(path.join(repo, '.gitignore'), '.ai/\n.worktrees/\n.nativ/\n');
fs.mkdirSync(path.join(repo, 'src', 'services'), { recursive: true });
fs.writeFileSync(path.join(repo, file), violation);
git(repo, 'add', '-A');
git(repo, 'commit', '-q', '-m', 'init');

// The rules config and plan are local, so the worktree sees them only through the main checkout.
fs.mkdirSync(path.join(repo, '.nativ'));
fs.writeFileSync(path.join(repo, '.nativ', 'config.json'), JSON.stringify({ rules: [rule] }));
fs.mkdirSync(path.join(repo, '.ai'));
const plan = {
  projectName: 'shrink-worktree', overallStatus: 'in_progress', activeMilestoneId: 'm1',
  lastUpdated: new Date().toISOString(),
  milestones: [{ id: 'm1', name: 'M', status: 'in_progress', tasks: [{
    id: taskId, title: 'Fix the violation in a worktree', assignedSubagent: 'backend', dependencies: [],
    status: 'in_progress', notes: '', targetFiles: [file], verificationCommand: 'node -e "process.exit(0)"',
  }] }],
};
fs.writeFileSync(path.join(repo, '.ai', 'master_plan.json'), JSON.stringify(plan));

// One accepted violation in the baseline, recorded in the history as an accept.
const [hit] = runProjectRules(repo, { targets: [file] }).open;
const entry = {
  rule: rule.id, file, what: hit.what, text: hit.text, at: '2026-01-01T00:00:00.000Z', by: 'Owner',
};
saveBaseline(repo, () => [entry]);
assert.equal(loadBaseline(repo).length, 1);
const baselineBefore = fs.readFileSync(baselinePath(repo), 'utf8');
const historyBefore = fs.readFileSync(historyPath(), 'utf8');
const linesBefore = readBaselineHistory(repo).length;

// Fixing the file in the worktree and completing the task leaves the baseline alone.
const created = await runWorktreeCreate(taskId, repo, { json: true });
assert.equal(created.success, true, JSON.stringify(created));
fs.writeFileSync(path.join(created.worktreeDir, file), clean);
const done = await completeTask({ taskId, root: repo, isolation: 'none' });
assert.equal(done.ok, true, JSON.stringify(done));
assert.equal(fs.readFileSync(baselinePath(repo), 'utf8'), baselineBefore);
assert.equal(fs.readFileSync(historyPath(), 'utf8'), historyBefore);
assert.equal(readBaselineHistory(repo).length, linesBefore);
console.log('  ok completing in a worktree leaves the baseline and its history unchanged');

// The merge brings the fix into the main checkout, and only then the entry goes.
const merged = await runWorktreeMerge(taskId, repo, { json: true });
assert.equal(merged.merged, true, JSON.stringify(merged));
assert.deepEqual(loadBaseline(repo), []);
const history = readBaselineHistory(repo);
assert.equal(history.length, linesBefore + 1);
const last = history.at(-1);
assert.equal(last.reason, 'shrink');
assert.equal(last.taskId, taskId);
console.log('  ok merging the worktree removes the entry and adds one history line for the task');

console.log('Baseline shrink through a worktree passed');
