import { testHome } from './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { checkRefactor } from '../dist/core/verifier/refactor-check.js';
import { lostTests, readTestCases } from '../dist/core/verifier/refactor-tests.js';
import { saveBaseline } from '../dist/core/rules/rule-baseline.js';
import { runProjectRules } from '../dist/core/rules/run-rules.js';
import { CircuitBreaker } from '../dist/governor/circuit-breaker.js';
import { resolveState, statePath } from '../dist/modules/state/index.js';

console.log('--- Refactor gate ---');
const TASK = 'task-refactor';
const START_AT = '2026-01-01T00:00:00.000Z';
const BEFORE_START = '2025-12-31T00:00:00.000Z';
const AFTER_START = '2026-01-02T00:00:00.000Z';
const PASSING_GATE = { success: true, exitCode: 0, stdout: '', stderr: '', durationMs: 0 };
const RULE = {
  id: 'NATIV-ARCH-001', check: 'imports', mode: 'block', files: ['src/'], except: ['src/models/'],
  forbid: ['left-pad'], reason: 'Only the app may import left-pad.', fix: 'Remove the import.',
};
const LEFT_PAD = "import pad from 'left-pad';\n";
const START_MATH = [
  'export function add(a, b) {', '  return a + b;', '}', 'export function sub(a, b) {', '  return a - b;', '}', '',
].join('\n');
const WITHOUT_SUB = 'export function add(a, b) {\n  return a + b;\n}\n';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const write = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};

// A check that prints one TAP line per name: ok when the module exports a function of that name.
function checkSource(names) {
  return [
    "import * as math from './src/math.mjs';",
    `const names = ${JSON.stringify(names)};`,
    'console.log(`1..${names.length}`);',
    'names.forEach((name, i) => {',
    "  console.log(`${typeof math[name] === 'function' ? 'ok' : 'not ok'} ${i + 1} - ${name}`);",
    '});',
  ].join('\n');
}

/** A git project whose start commit holds the given files, with the task's start recorded. */
function startProject(files) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(testHome, 'refactor-')));
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'commit.gpgsign', 'false');
  for (const [rel, text] of Object.entries(files)) write(dir, rel, text);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'start');
  CircuitBreaker.recordBaseline(dir, TASK, git(dir, 'rev-parse', 'HEAD'));
  return dir;
}

const standardStart = (extra = {}) => ({
  'check.mjs': checkSource(['add', 'sub']), 'src/math.mjs': START_MATH, ...extra,
});

const refactorTask = (extra = {}) => ({
  id: TASK, title: 'Refactor math', status: 'in_progress', claimedAt: START_AT,
  verificationCommand: 'node check.mjs', targetFiles: ['src/math.mjs'],
  refactor: { file: 'src/math.mjs' }, ...extra,
});

const moduleTask = refactorTask({ refactor: { file: 'src/math.mjs', module: 'math' } });

function setRules(dir) {
  fs.mkdirSync(path.join(dir, '.ai'), { recursive: true });
  write(dir, '.nativ/config.json', JSON.stringify({ rules: [RULE] }));
}

function setModules(dir, exportsList) {
  const map = {
    version: 1, layout: 'modular-monolith',
    modules: { math: { owns: ['src/math.mjs'], mayImport: '*', entry: ['src/math.mjs'], exports: exportsList } },
  };
  const file = statePath(resolveState(dir), 'moduleMap');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(map));
}

/** A baseline entry for the one open hit the rule finds in the file now. */
function baselineEntryFor(dir, file, at) {
  const hit = runProjectRules(dir, { targets: [file] }).open[0];
  return { rule: RULE.id, file, what: hit.what, text: hit.text, at };
}

const ruleFindings = (outcome, rule) => outcome.findings.filter((f) => f.rule === rule);

console.log('--- test list readers ---');
assert.deepEqual(
  readTestCases('1..2\nok 1 - adds\nnot ok 2 - subtracts\n').map((c) => [c.name, c.status]),
  [['adds', 'passed'], ['subtracts', 'failed']],
);
assert.equal(readTestCases('all good\n'), null);
console.log('  ok TAP output is read, plain output is not');

const before = [{ name: 'adds', status: 'passed' }, { name: 'subtracts', status: 'skipped' }];
assert.deepEqual(lostTests(before, [{ name: 'adds', status: 'skipped' }]), [
  { name: 'adds', state: 'skipped' },
]);
assert.deepEqual(lostTests(before, [{ name: 'adds', status: 'passed' }, { name: 'subtracts', status: 'passed' }]), []);
console.log('  ok a passing test that is missing, failing or skipped is lost; new tests are fine');

console.log('--- refactor checks ---');
const clean = startProject(standardStart());
write(clean, 'src/math.mjs', START_MATH.replace('return a + b;', 'return b + a;'));
const cleanOutcome = await checkRefactor(clean, clean, refactorTask(), 60_000, PASSING_GATE);
assert.deepEqual(cleanOutcome.findings, []);
assert.deepEqual(cleanOutcome.notes, []);
console.log('  ok a clean refactor passes with no notes');

const droppedTest = startProject(standardStart());
write(droppedTest, 'src/math.mjs', WITHOUT_SUB);
const broke = await checkRefactor(droppedTest, droppedTest, refactorTask(), 60_000, PASSING_GATE);
const [behaviour] = ruleFindings(broke, 'NATIV-REFACTOR-001');
assert.equal(ruleFindings(broke, 'NATIV-REFACTOR-001').length, 1);
assert.equal(behaviour.file, 'src/math.mjs');
assert.match(behaviour.message, /test "sub" passed before and is failing now/);
assert.match(behaviour.reason, /must keep every test/);
assert.ok(behaviour.fix);
assert.equal(ruleFindings(broke, 'NATIV-REFACTOR-002').length, 1, 'the removed export is a finding too');
console.log('  ok a test that fails now is a finding with id, file and fix');

const missingTest = startProject(standardStart());
write(missingTest, 'check.mjs', checkSource(['add']));
const missing = await checkRefactor(missingTest, missingTest, refactorTask(), 60_000, PASSING_GATE);
assert.match(ruleFindings(missing, 'NATIV-REFACTOR-001')[0].message, /test "sub" passed before and is missing now/);
assert.deepEqual(missing.notes, []);
console.log('  ok a test that is missing now is a finding naming the test');

const addedExport = startProject(standardStart());
write(addedExport, 'src/math.mjs', `${START_MATH}export function mul(a, b) {\n  return a * b;\n}\n`);
const added = await checkRefactor(addedExport, addedExport, refactorTask(), 60_000, PASSING_GATE);
assert.equal(ruleFindings(added, 'NATIV-REFACTOR-002').length, 1);
assert.match(
  ruleFindings(added, 'NATIV-REFACTOR-002')[0].message,
  /exports mul, which the module map does not declare/,
);
console.log('  ok an unapproved export is a finding without a module map');

const declared = startProject(standardStart());
setModules(declared, ['add', 'sub', 'mul']);
write(declared, 'src/math.mjs', `${START_MATH}export function mul(a, b) {\n  return a * b;\n}\n`);
const approved = await checkRefactor(declared, declared, moduleTask, 60_000, PASSING_GATE);
assert.deepEqual(ruleFindings(approved, 'NATIV-REFACTOR-002'), []);
console.log('  ok an export the module map declares passes');

const removedExport = startProject(standardStart());
setModules(removedExport, ['add', 'sub']);
write(removedExport, 'src/math.mjs', WITHOUT_SUB);
const gone = await checkRefactor(removedExport, removedExport, moduleTask, 60_000, PASSING_GATE);
assert.match(ruleFindings(gone, 'NATIV-REFACTOR-002')[0].message, /module math no longer exports sub/);
console.log('  ok a removed export of a module is a finding even when declared');

console.log('--- exit-code fallback ---');
const exitStart = startProject({ 'check.mjs': "console.log('all good');\n", 'src/math.mjs': START_MATH });
write(exitStart, 'check.mjs', "console.log('all good');\nprocess.exit(1);\n");
const exitBroke = await checkRefactor(exitStart, exitStart, refactorTask(), 60_000, PASSING_GATE);
assert.equal(ruleFindings(exitBroke, 'NATIV-REFACTOR-001').length, 1);
assert.match(ruleFindings(exitBroke, 'NATIV-REFACTOR-001')[0].message, /exits with code 1 now/);
assert.match(exitBroke.notes[0], /compared by exit code/);
console.log('  ok without a test list, a start-passing check that fails now is a finding by exit code');

const exitSame = startProject({ 'check.mjs': "console.log('all good');\n", 'src/math.mjs': START_MATH });
const exitPass = await checkRefactor(exitSame, exitSame, refactorTask(), 60_000, PASSING_GATE);
assert.deepEqual(exitPass.findings, []);
assert.match(exitPass.notes[0], /Behaviour compared by exit code/);
console.log('  ok the pass says the comparison was by exit code');

console.log('--- acceptance evidence ---');
const evidence = startProject(standardStart());
write(evidence, 'src/math.mjs', START_MATH.replace('return a + b;', 'return b + a;'));
const stale = { acceptance: { results: [{ id: 'c1', outcome: 'stale' }, { id: 'c2', outcome: 'passed' }] } };
const evidenceTask = refactorTask({ acceptanceMap: {} });
const staleGate = { ...PASSING_GATE, ...stale };
const staleOutcome = await checkRefactor(evidence, evidence, evidenceTask, 60_000, staleGate);
assert.deepEqual(staleOutcome.findings.map((f) => f.message), ['acceptance criterion c1 is stale']);
console.log('  ok a stale acceptance criterion blocks the refactor');

console.log('--- baseline ---');
const leftPadFiles = { 'src/math.mjs': `${LEFT_PAD}${START_MATH}`, 'check.mjs': checkSource(['add', 'sub']) };
const baselineStart = startProject(leftPadFiles);
setRules(baselineStart);
saveBaseline(baselineStart, () => [baselineEntryFor(baselineStart, 'src/math.mjs', BEFORE_START)]);
write(baselineStart, 'src/math.mjs', `${LEFT_PAD}${START_MATH.replace('return a + b;', 'return b + a;')}`);
const kept = await checkRefactor(baselineStart, baselineStart, refactorTask(), 60_000, PASSING_GATE);
assert.match(ruleFindings(kept, 'NATIV-REFACTOR-003')[0].message, /removes no baseline entry, though the file had 1/);
console.log('  ok a refactor that leaves a baselined violation is blocked');

const fixed = startProject({ 'src/math.mjs': `${LEFT_PAD}${START_MATH}`, 'check.mjs': checkSource(['add', 'sub']) });
setRules(fixed);
saveBaseline(fixed, () => [baselineEntryFor(fixed, 'src/math.mjs', BEFORE_START)]);
write(fixed, 'src/math.mjs', START_MATH);
const removedEntry = await checkRefactor(fixed, fixed, refactorTask(), 60_000, PASSING_GATE);
assert.deepEqual(ruleFindings(removedEntry, 'NATIV-REFACTOR-003'), []);
console.log('  ok a refactor that removes its baselined violation passes');

const newViolation = startProject(standardStart());
setRules(newViolation);
write(newViolation, 'src/math.mjs', `${LEFT_PAD}${START_MATH}`);
const fresh = await checkRefactor(newViolation, newViolation, refactorTask(), 60_000, PASSING_GATE);
assert.match(ruleFindings(fresh, 'NATIV-REFACTOR-003')[0].message, /NATIV-ARCH-001 finds a new violation/);
console.log('  ok a new violation is blocked');

const addedEntry = startProject(leftPadFiles);
setRules(addedEntry);
saveBaseline(addedEntry, () => [baselineEntryFor(addedEntry, 'src/math.mjs', AFTER_START)]);
const grown = await checkRefactor(addedEntry, addedEntry, refactorTask(), 60_000, PASSING_GATE);
assert.match(ruleFindings(grown, 'NATIV-REFACTOR-003')[0].message, /adds a baseline entry for NATIV-ARCH-001/);
console.log('  ok a baseline entry added during the task is blocked');
