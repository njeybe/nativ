import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadProfile, setProfile, resolveActiveProfileSettings, PROFILE_DEFAULTS } from '../dist/core/profiles.js';
import { loadEnforcementMode } from '../dist/core/enforcement.js';
import { refuseHeadless, hasHeadlessOverride } from '../dist/core/human-gate.js';
import { TestIntegrityGuard } from '../dist/governor/test-integrity.js';

console.log('--- Starting Adaptive Ceremony Profiles Tests ---');

function createTempProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-profile-test-'));
  fs.mkdirSync(path.join(dir, '.ai'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.nativ'), { recursive: true });
  return dir;
}

const dir = createTempProject();

// Test 1: Default profile is enterprise
assert.equal(loadProfile(dir), 'enterprise', 'default profile is enterprise');
assert.equal(loadEnforcementMode(dir), 'block', 'default enforcement in enterprise is block');
assert.equal(PROFILE_DEFAULTS.enterprise.enforcement, 'block', 'profile enforcement modes');
assert.equal(PROFILE_DEFAULTS.solo.enforcement, 'block', 'profile enforcement modes');
assert.equal(PROFILE_DEFAULTS.prototype.enforcement, 'warn', 'profile enforcement modes');

// Test 2: Switch to prototype profile
const protoSettings = setProfile(dir, 'prototype');
assert.equal(protoSettings.profile, 'prototype');
assert.equal(protoSettings.enforcement, 'warn');
assert.equal(protoSettings.governorMode, 'auto_adopt');
assert.equal(protoSettings.testIntegrity, 'off');

assert.equal(loadProfile(dir), 'prototype');
assert.equal(loadEnforcementMode(dir), 'warn', 'prototype mode relaxes enforcement to warn');

// Test 3: TestIntegrityGuard respects prototype mode / testIntegrity: off
const integrityReport = TestIntegrityGuard.evaluate(dir, 'task-01');
assert.equal(integrityReport.approved, true, 'test integrity approved when profile is prototype');
assert.match(integrityReport.message, /Test integrity check disabled/);

// Test 4: Switch to solo profile
const soloSettings = setProfile(dir, 'solo');
assert.equal(soloSettings.profile, 'solo');
assert.equal(soloSettings.enforcement, 'block');
assert.equal(soloSettings.governorMode, 'auto_adopt');
assert.equal(loadEnforcementMode(dir), 'block', 'solo mode blocks');

// Test 5: CI Headless overrides
// CI=true no longer opens the gate; only the explicit override does
const origCI = process.env.CI;
const origOverride = process.env.NATIV_HEADLESS_OVERRIDE;
try {
  delete process.env.NATIV_HEADLESS_OVERRIDE;
  delete process.env.NATIV_CI_OVERRIDE;
  process.env.CI = 'true';
  assert.equal(hasHeadlessOverride(), false, 'CI=true does not open the gate');
  process.env.NATIV_HEADLESS_OVERRIDE = '1';
  assert.equal(hasHeadlessOverride(), true, 'explicit override opens the gate');
  assert.equal(refuseHeadless('nativ task complete --no-verify'), false, 'override skips the refusal');
} finally {
  if (origCI !== undefined) process.env.CI = origCI;
  else delete process.env.CI;
  if (origOverride !== undefined) process.env.NATIV_HEADLESS_OVERRIDE = origOverride;
  else delete process.env.NATIV_HEADLESS_OVERRIDE;
}

{
  const { loadVerifySettings, resolveActiveProfileSettings: rs } = await import('../dist/core/profiles.js');
  const s = rs(dir);
  assert.equal(s.verifyIsolation, 'clean');
  assert.equal(s.skippedCheck, 'warn');
  fs.writeFileSync(path.join(dir, '.nativ', 'config.json'), JSON.stringify({
    profile: 'solo', skippedCheck: 'block', verifyIsolation: 'bogus',
    verifyEnv: ['FOO', 'CI', 'NATIV_X', 'GITLAB_CI'],
  }));
  const o = rs(dir);
  assert.equal(o.skippedCheck, 'block');
  assert.equal(o.verifyIsolation, 'clean', 'invalid ignored');
  const v = loadVerifySettings(dir);
  assert.deepEqual(v.verifyEnv, ['FOO']);
  assert.deepEqual(v.verifyLinks, ['node_modules', '.venv', 'venv']);
}

const SUITE = "import assert from 'node:assert';\ntest('a', () => { assert(1); });\n";

function git(cwd, ...args) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(res.status, 0, `git ${args.join(' ')}: ${res.stderr}`);
}

// A deleted suite is what the guard refuses; the saved config decides whether it runs.
function deletedSuiteVerdict(config) {
  const projectDir = createTempProject();
  try {
    fs.writeFileSync(path.join(projectDir, '.nativ', 'config.json'), JSON.stringify(config));
    fs.mkdirSync(path.join(projectDir, 'tests'));
    fs.writeFileSync(path.join(projectDir, 'tests', 'test-old.mjs'), SUITE);
    git(projectDir, 'init', '-q');
    git(projectDir, 'config', 'user.email', 't@example.com');
    git(projectDir, 'config', 'user.name', 'T');
    git(projectDir, 'add', '-A');
    git(projectDir, 'commit', '-q', '-m', 'base');
    fs.rmSync(path.join(projectDir, 'tests', 'test-old.mjs'));
    return TestIntegrityGuard.evaluate(projectDir, 'task-01');
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
}

// Test 6: a saved testIntegrity block runs the check under the prototype profile
const blockVerdict = deletedSuiteVerdict({ profile: 'prototype', testIntegrity: 'block' });
assert.equal(blockVerdict.approved, false, 'prototype with testIntegrity block refuses a deleted suite');
assert.deepEqual(blockVerdict.findings.map((f) => f.rule), ['TEST_SUITE_DELETED']);

// Test 7: the prototype profile alone, with nothing saved, keeps the check off
const protoVerdict = deletedSuiteVerdict({ profile: 'prototype' });
assert.equal(protoVerdict.approved, true, 'prototype alone lets a deleted suite through');
assert.match(protoVerdict.message, /Test integrity check disabled/);

// Test 8: testIntegrity off switches the check off under enterprise too
const offVerdict = deletedSuiteVerdict({ profile: 'enterprise', testIntegrity: 'off' });
assert.equal(offVerdict.approved, true, 'enterprise with testIntegrity off lets a deleted suite through');
assert.match(offVerdict.message, /Test integrity check disabled/);

// Test 9: solo shows test integrity as block, and a saved warn shows as block too
function shownIntegrity(config) {
  const projectDir = createTempProject();
  try {
    fs.writeFileSync(path.join(projectDir, '.nativ', 'config.json'), JSON.stringify(config));
    return resolveActiveProfileSettings(projectDir).testIntegrity;
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
}
assert.equal(shownIntegrity({ profile: 'solo' }), 'block', 'solo shows test integrity as block');
const savedWarn = shownIntegrity({ profile: 'solo', testIntegrity: 'warn' });
assert.equal(savedWarn, 'block', 'a saved warn shows as block');

// Test 10: solo still refuses a deleted suite, now that it shows block
const soloVerdict = deletedSuiteVerdict({ profile: 'solo' });
assert.equal(soloVerdict.approved, false, 'solo refuses a deleted suite');
assert.deepEqual(soloVerdict.findings.map((f) => f.rule), ['TEST_SUITE_DELETED']);

console.log('✔ Test 1: Default enterprise profile');
console.log('✔ Test 2: Prototype profile relaxation');
console.log('✔ Test 3: Test integrity bypass in prototype');
console.log('✔ Test 4: Solo profile configuration');
console.log('✔ Test 5: Headless execution in CI');
console.log('✔ Test 6: Saved block runs the integrity check under prototype');
console.log('✔ Test 7: Prototype alone keeps the integrity check off');
console.log('✔ Test 8: Enterprise with testIntegrity off keeps the check off');
console.log('✔ Test 9: Solo shows test integrity as block, and a saved warn shows as block');
console.log('✔ Test 10: Solo still refuses a deleted suite');
console.log('--- All Adaptive Profiles Tests Passed ---');
