// A criterion that states a rule gets one property suggestion. It is shown by task add and task
// complete, never blocks, and is off when acceptance mode is off.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { propertyHint } from '../dist/app/property-hint.js';
import { addTask } from '../dist/app/task-add.js';
import { completeTask } from '../dist/app/task-complete.js';
import { renderComplete } from '../dist/app/task-text.js';

console.log('--- Property hint tests ---');

const ADVICE = 'A property check tries many generated inputs: see docs/evidence.md, Property checks. '
  + 'Example tests are fine too.';
const suggestion = (ids) => `${ids} a rule for every input. ${ADVICE}`;
const unitMap = { checks: { unit: { run: 'node -e 0', kind: 'unit' } }, criteria: {} };
const propertyMap = {
  checks: { fuzz: { run: 'node -e 0', kind: 'property' } },
  criteria: { 'AC-1': { evidence: [{ check: 'fuzz' }] } },
};
const reviewMap = { checks: {}, criteria: { 'AC-1': { review: 'A person reads the copy.' } } };
const made = [];

const RULE_TEXTS = [
  'never loses an order', 'always returns JSON', 'for any valid input', 'For Every user, the total holds',
  'for all carts', 'at most five retries', 'at least one item', 'two calls give the same result',
  'no two users share an id', 'whatever the locale',
];
for (const text of RULE_TEXTS) {
  assert.notEqual(propertyHint([`AC-1: ${text}`], undefined), null, text);
}
console.log('  ok rule-like criteria get a suggestion');

for (const text of ['The button is blue', 'neverland', 'alwaysOn tests']) {
  assert.equal(propertyHint([`AC-1: ${text}`], undefined), null, text);
}
console.log('  ok ordinary criteria get none');

assert.equal(propertyHint(['AC-7: for every input, the total is positive'], undefined),
  suggestion('AC-7 states'));
assert.equal(propertyHint(['AC-1: never leaks'], unitMap), suggestion('AC-1 states'));
assert.equal(propertyHint(['AC-1: never leaks'], propertyMap), null);
assert.equal(propertyHint(['AC-1: never leaks'], reviewMap), null);
console.log('  ok a mapped unit check is still suggested; property evidence and review are not');

const many = ['AC-1: never a', 'AC-2: always b', 'AC-3: at least c', 'AC-4: whatever d', 'AC-5: no two e'];
assert.equal(propertyHint(many, undefined), suggestion('AC-1, AC-2, AC-3 and 2 more state'));
assert.equal(propertyHint(['AC-1: the button is blue', 'AC-2: never leaks'], undefined),
  suggestion('AC-2 states'));
console.log('  ok at most three ids are named, then the count');

function makeDir(mode, tasks) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-property-hint-'));
  made.push(dir);
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '-q');
  git('config', 'user.email', 't@t.t');
  git('config', 'user.name', 't');
  fs.writeFileSync(path.join(dir, '.gitignore'), '.ai/\n.nativ/\n.worktrees/\n');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  fs.mkdirSync(path.join(dir, '.ai'));
  fs.mkdirSync(path.join(dir, '.nativ'));
  fs.writeFileSync(path.join(dir, '.nativ', 'config.json'), JSON.stringify({ acceptance: { mode } }));
  const plan = {
    projectName: 'hint', overallStatus: 'in_progress', activeMilestoneId: 'm1',
    lastUpdated: new Date().toISOString(),
    milestones: [{ id: 'm1', name: 'M', status: 'in_progress', tasks }],
  };
  fs.writeFileSync(path.join(dir, '.ai', 'master_plan.json'), JSON.stringify(plan, null, 2));
  return dir;
}

const statusOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, '.ai', 'master_plan.json'), 'utf8'))
  .milestones[0].tasks[0].status;

function baseTask(criteria) {
  return {
    id: 'task-x', title: 'X', assignedSubagent: 'backend', dependencies: [], status: 'in_progress',
    notes: '', targetFiles: ['a.txt'], verificationCommand: 'node -e 0', acceptanceCriteria: criteria,
  };
}

async function addCapturingErrors(dir, criteria) {
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    const added = await addTask({
      title: 'Ledger', root: dir, options: { verify: 'node -e 0', accept: criteria },
    }, { planCheck: () => null });
    return { added, errors };
  } finally {
    console.error = original;
  }
}

try {
  const hinted = makeDir('warn', []);
  const shown = await addCapturingErrors(hinted, ['AC-1: never loses an order']);
  assert.equal(shown.added.ok, true, JSON.stringify(shown.added));
  assert.deepEqual(shown.errors, [`Suggestion: ${suggestion('AC-1 states')}`]);

  const plain = await addCapturingErrors(hinted, ['AC-2: the button is blue']);
  assert.equal(plain.added.ok, true);
  assert.deepEqual(plain.errors, []);

  const off = makeDir('off', []);
  const silent = await addCapturingErrors(off, ['AC-1: never loses an order']);
  assert.equal(silent.added.ok, true);
  assert.deepEqual(silent.errors, []);
  console.log('  ok task add prints the suggestion once, and not when mode is off');

  const withHint = makeDir('warn', [baseTask(['AC-1: never loses an order'])]);
  fs.writeFileSync(path.join(withHint, 'a.txt'), 'two\n');
  const done = await completeTask({ taskId: 'task-x', root: withHint, isolation: 'none' });
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(done.info.propertyHint, suggestion('AC-1 states'));
  const text = renderComplete(done, 'task-x').lines.map((l) => l.text).join('\n');
  assert.equal(text.split('Suggestion: ').length - 1, 1, text);
  assert.ok(text.indexOf('Verification passed') < text.indexOf('Suggestion: '), text);

  const withoutHint = makeDir('off', [baseTask(['AC-1: never loses an order'])]);
  fs.writeFileSync(path.join(withoutHint, 'a.txt'), 'two\n');
  const plainDone = await completeTask({ taskId: 'task-x', root: withoutHint, isolation: 'none' });
  assert.equal(plainDone.ok, true, JSON.stringify(plainDone));
  assert.equal(plainDone.info.propertyHint, undefined);
  assert.equal(statusOf(withHint), 'completed');
  assert.equal(statusOf(withoutHint), 'completed');
  console.log('  ok a task completes the same with the hint, and the hint shows once after the proof');
} finally {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
}
