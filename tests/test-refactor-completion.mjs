// The refactor gate on the real completion path: a finding refuses the task, a repair completes it.
import { testHome } from './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { completeTask } from '../dist/app/task-complete.js';
import { loadLedger } from '../dist/core/task-ledger.js';
import { CircuitBreaker } from '../dist/governor/circuit-breaker.js';

console.log('--- Refactor completion ---');
const TASK = 'task-refactor';
const FILE = 'src/math.mjs';
const CHECK_FILE = 'check.mjs';
const CHECK = `node ${CHECK_FILE}`;
const START_MATH = [
  'export function add(a, b) {', '  return a + b;', '}', 'export function sub(a, b) {', '  return a - b;', '}', '',
].join('\n');
// Drops sub. The check only imports add, so it still passes.
const WITHOUT_SUB = 'export function add(a, b) {\n  return a + b;\n}\n';
// Keeps sub and changes the file, so the task still counts as changed.
const REPAIRED = `// Sum and difference stay exported together.\n${START_MATH}`;
const CHECK_SOURCE = "import { add } from './src/math.mjs';\nif (add(2, 3) !== 5) process.exit(1);\n";

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const write = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const taskOf = (dir) => JSON.parse(
  fs.readFileSync(path.join(dir, '.ai', 'master_plan.json'), 'utf8'),
).milestones[0].tasks[0];
const failures = (dir) => loadLedger(dir)[TASK]?.verifyFailures ?? 0;
const complete = (dir) => completeTask({ taskId: TASK, root: dir, isolation: 'none' });

/** A git project at the start commit with one in-progress task, its start recorded. */
function project(extra) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(testHome, 'refactor-completion-')));
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'commit.gpgsign', 'false');
  write(dir, '.gitignore', '.ai/\n.worktrees/\n');
  write(dir, CHECK_FILE, CHECK_SOURCE);
  write(dir, FILE, START_MATH);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'start');
  const task = {
    id: TASK, title: 'Refactor math', description: '', assignedSubagent: 'backend', dependencies: [],
    status: 'in_progress', claimedAt: '2026-12-20T00:00:00.000Z', targetFiles: [FILE],
    verificationCommand: CHECK, notes: '', ...extra,
  };
  write(dir, '.ai/master_plan.json', JSON.stringify({
    version: '1.0.0', projectName: 'refactor-completion', lastUpdated: '2026-12-01T00:00:00.000Z',
    overallStatus: 'in_progress', activeMilestoneId: 'm1',
    milestones: [{ id: 'm1', name: 'Refactor', status: 'in_progress', tasks: [task] }],
  }));
  // The start is recorded once .ai exists: the ledger lives in the state folder under it.
  CircuitBreaker.recordBaseline(dir, TASK, git(dir, 'rev-parse', 'HEAD'));
  return dir;
}

console.log('--- A finding refuses the completion, a repair completes it ---');
const refactor = project({ refactor: { file: FILE } });
write(refactor, FILE, WITHOUT_SUB);
const refused = await complete(refactor);
const refusedText = JSON.stringify(refused);
assert.equal(refused.ok, false, refusedText);
assert.equal(refused.code, 'verify_failed', refusedText);
assert.match(refusedText, /Refactor check failed/);
assert.match(refusedText, /NATIV-REFACTOR-002/);
assert.match(refusedText, /no longer exports sub/);
assert.equal(taskOf(refactor).status, 'in_progress');
assert.equal(failures(refactor), 1, 'one failed attempt is recorded');
console.log('  ok the finding refuses the completion and records one attempt');

write(refactor, FILE, REPAIRED);
const done = await complete(refactor);
assert.equal(done.ok, true, JSON.stringify(done));
assert.equal(taskOf(refactor).status, 'completed');
assert.ok(
  done.info.verification.warnings.some((w) => /Behaviour compared by exit code/.test(w)),
  JSON.stringify(done.info.verification.warnings),
);
console.log('  ok the repair completes and the check notes show as warnings');

console.log('--- A normal task with the same change is not affected ---');
const normal = project({});
write(normal, FILE, WITHOUT_SUB);
const plain = await complete(normal);
assert.equal(plain.ok, true, JSON.stringify(plain));
assert.equal(taskOf(normal).status, 'completed');
console.log('  ok a task without a refactor field completes');

console.log('--- A refactor whose own check fails does not run the refactor check ---');
const broken = project({ refactor: { file: FILE }, verificationCommand: 'node -e "process.exit(1)"' });
write(broken, FILE, WITHOUT_SUB);
const failed = await complete(broken);
const failedText = JSON.stringify(failed);
assert.equal(failed.ok, false, failedText);
assert.equal(failed.code, 'verify_failed', failedText);
assert.equal(failed.failure.exitCode, 1);
assert.doesNotMatch(failedText, /Refactor check failed/);
assert.doesNotMatch(failedText, /NATIV-REFACTOR/);
assert.equal(taskOf(broken).status, 'in_progress');
console.log('  ok the task check failure is shown and the refactor check does not run');

console.log('refactor completion ok');
