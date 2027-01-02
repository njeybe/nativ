import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { TestIntegrityGuard } from '../dist/governor/test-integrity.js';

const SUITE = "import assert from 'node:assert';\ntest('a', () => { assert(1); assert(2); });\n";

function git(cwd, ...args) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, `git ${args.join(' ')}: ${res.stderr}`);
}

function makeRepo(retiresTests, folder = 'tests') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-retire-'));
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  fs.mkdirSync(path.join(dir, folder));
  fs.mkdirSync(path.join(dir, '.ai'));
  for (const name of ['old', 'keep']) fs.writeFileSync(path.join(dir, folder, `test-${name}.mjs`), SUITE);
  const task = { id: 'task-1', ...(retiresTests ? { retiresTests } : {}) };
  const plan = { milestones: [{ id: 'm1', tasks: [task] }] };
  fs.writeFileSync(path.join(dir, '.ai', 'master_plan.json'), JSON.stringify(plan));
  git(dir, 'add', folder);
  git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}

const run = (dir) => TestIntegrityGuard.evaluate(dir, 'task-1');
const rm = (dir, name, folder = 'tests') => fs.rmSync(path.join(dir, folder, `test-${name}.mjs`));
const rules = (report) => report.findings.map((f) => `${f.rule}:${f.path}`);

// A listed deleted suite passes.
let dir = makeRepo(['tests/test-old.mjs']);
rm(dir, 'old');
assert.equal(run(dir).approved, true, 'listed deletion passes');

// Windows-style separators in the list still match.
dir = makeRepo(['tests\\test-old.mjs']);
rm(dir, 'old');
assert.equal(run(dir).approved, true, 'backslash entry matches');

// A deleted suite that is not listed still fails.
dir = makeRepo(['tests/test-old.mjs']);
rm(dir, 'keep');
let report = run(dir);
assert.equal(report.approved, false);
assert.deepEqual(rules(report), ['TEST_SUITE_DELETED:tests/test-keep.mjs']);

// Listing one suite does not excuse deleting another.
dir = makeRepo(['tests/test-old.mjs']);
rm(dir, 'old');
rm(dir, 'keep');
report = run(dir);
assert.equal(report.approved, false);
assert.deepEqual(rules(report), ['TEST_SUITE_DELETED:tests/test-keep.mjs']);

// A listed suite in another folder, such as test/, is accepted the same way.
dir = makeRepo(['test/test-old.mjs'], 'test');
rm(dir, 'old', 'test');
assert.equal(run(dir).approved, true, 'listed deletion passes outside tests/');

// A task without the field behaves as before.
dir = makeRepo();
rm(dir, 'old');
assert.equal(run(dir).approved, false, 'no retiresTests means deletion fails');

// An empty list retires nothing.
dir = makeRepo([]);
rm(dir, 'old');
assert.equal(run(dir).approved, false, 'empty list means deletion fails');

// A listed suite that is edited, not deleted, is still checked for weakening.
dir = makeRepo(['tests/test-old.mjs']);
fs.writeFileSync(path.join(dir, 'tests', 'test-old.mjs'), "test('a', () => {});\n");
report = run(dir);
assert.equal(report.approved, false);
assert.ok(rules(report).includes('TEST_ASSERTIONS_REMOVED:tests/test-old.mjs'));

// Another task's list does not apply.
dir = makeRepo(['tests/test-old.mjs']);
rm(dir, 'old');
assert.equal(TestIntegrityGuard.evaluate(dir, 'task-2').approved, false, 'other task id retires nothing');

// An unreadable plan retires nothing.
dir = makeRepo(['tests/test-old.mjs']);
fs.writeFileSync(path.join(dir, '.ai', 'master_plan.json'), '{not json');
rm(dir, 'old');
assert.equal(run(dir).approved, false, 'bad plan is strict');

console.log('test-integrity retiresTests: ok');
