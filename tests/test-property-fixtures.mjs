// Property checks on real tools: a fast-check project and a Hypothesis project, each run
// through nativ's acceptance gate. The buggy cart must block; the fixed cart must pass.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAcceptance } from '../dist/modules/gate/index.js';
import { writeSettings } from '../dist/core/settings/load.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtureRoot = path.join(repo, 'tests', 'fixtures', 'property-cart');
const tmpBase = fs.realpathSync(os.tmpdir());
process.env.GIT_CEILING_DIRECTORIES = tmpBase;
const SEED = 4242;
const RUNS = 500;
const LINK_TYPE = process.platform === 'win32' ? 'junction' : 'dir';
const REQUIRE_HYPOTHESIS = process.env.NATIV_REQUIRE_HYPOTHESIS === '1';
const made = [];

const read = (rel) => JSON.parse(fs.readFileSync(path.join(fixtureRoot, rel), 'utf8'));

const JS = {
  name: 'fast-check',
  check: 'cart',
  buggy: 'cart.mjs.txt',
  fixed: 'cart.fixed.mjs.txt',
  files: (moduleFile) => [
    [moduleFile, 'cart.mjs'],
    ['cart.property.test.mjs.txt', 'cart.property.test.mjs'],
  ],
};

const PY = {
  name: 'hypothesis',
  check: 'cart_py',
  buggy: 'cart.py.txt',
  fixed: 'cart.fixed.py.txt',
  files: (moduleFile) => [
    [moduleFile, 'cart.py'],
    ['test_cart.py.txt', 'test_cart.py'],
  ],
};

/** The first of python3 and python that can import hypothesis and pytest, or undefined. */
function findPython() {
  for (const bin of ['python3', 'python']) {
    const probe = spawnSync(bin, ['-c', 'import hypothesis, pytest'], { encoding: 'utf8' });
    if (probe.status === 0) return bin;
  }
  return undefined;
}

/** A temp git project with the fixture files; JS projects link this repo's node_modules. */
function makeProject(language, moduleFile) {
  const dir = fs.mkdtempSync(path.join(tmpBase, 'nativ-property-'));
  made.push(dir);
  for (const [from, to] of language.files(moduleFile)) {
    fs.copyFileSync(path.join(fixtureRoot, from), path.join(dir, to));
  }
  if (language === JS) {
    fs.symlinkSync(path.join(repo, 'node_modules'), path.join(dir, 'node_modules'), LINK_TYPE);
  }
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules\n');
  writeSettings(dir, { acceptance: { mode: 'block', propertyMinRuns: 100 } });
  git('init', '-q');
  git('add', '-A');
  const identity = ['-c', 'user.name=nativ-test', '-c', 'user.email=test@nativ.invalid'];
  git(...identity, 'commit', '-qm', 'fixture');
  return dir;
}

/** The task with only this language's check as the evidence for AC-7. */
function taskFor(language, python) {
  const task = read('task.json');
  const check = task.acceptanceMap.checks[language.check];
  check.run = check.run.replace('{python}', python ?? 'python3');
  task.acceptanceMap.criteria['AC-7'] = { evidence: [{ check: language.check }] };
  return task;
}

const options = (dir) => ({ cwd: dir, configDir: dir, timeout: 120_000, seed: SEED });

async function proveLanguage(language, python) {
  const task = taskFor(language, python);
  const check = task.acceptanceMap.checks[language.check];

  // The buggy cart blocks with the rule id, the seed, the smallest input and the rerun command
  const buggyDir = makeProject(language, language.buggy);
  const buggy = await runAcceptance(task, options(buggyDir));
  assert.equal(buggy.mode, 'block');
  const [criterion] = buggy.results;
  assert.equal(criterion.id, 'AC-7');
  assert.equal(criterion.outcome, 'failed', JSON.stringify(criterion));
  assert.ok(criterion.reason.startsWith('NATIV-PROP-001 Property failed'), criterion.reason);
  assert.ok(criterion.reason.includes(`(seed ${SEED})`), criterion.reason);
  assert.ok(criterion.reason.includes('Smallest failing input: '), criterion.reason);
  const rerun = `Rerun: NATIV_TEST_SEED=${SEED} NATIV_PROPERTY_RUNS=${RUNS} ${check.run}`;
  assert.ok(criterion.reason.includes(rerun), criterion.reason);
  assert.equal(buggy.counts.verified, 0);
  assert.equal(buggy.checks[0].property.tool, language.name);
  assert.ok(buggy.checks[0].property.failure.counterexample.length > 0);

  // The same seed gives the same input twice
  const again = await runAcceptance(task, options(buggyDir));
  assert.equal(again.results[0].reason, criterion.reason);

  // The fixed cart passes, and the proof holds the seed and the run count
  const fixed = await runAcceptance(task, options(makeProject(language, language.fixed)));
  assert.equal(fixed.results[0].outcome, 'passed', JSON.stringify(fixed.results[0]));
  assert.deepEqual(fixed.checks[0].property, { tool: language.name, seed: SEED, runs: RUNS });
  console.log(`  ${language.name}: the buggy cart blocks and the fixed cart passes`);
}

try {
  await proveLanguage(JS);
  const python = findPython();
  if (python) {
    await proveLanguage(PY, python);
  } else if (REQUIRE_HYPOTHESIS) {
    throw new Error('NATIV_REQUIRE_HYPOTHESIS is 1 but python3 and python cannot import hypothesis and pytest');
  } else {
    console.log('SKIPPED: hypothesis fixture, no python3 or python with hypothesis and pytest');
  }
  console.log('property fixtures: ok');
} finally {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
}
