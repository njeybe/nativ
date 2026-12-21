import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HUMAN_ONLY_COMMANDS } from '../dist/modules/state/command-policy.js';
import { applyAcceptance } from '../dist/core/verifier/task-verifier.js';
import { loadProof } from '../dist/core/acceptance/proof-store.js';

process.env.NATIV_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'journey-followup-home-'));

// AC-02
const agree = HUMAN_ONLY_COMMANDS.indexOf('plan agree');
assert.ok(agree >= 0);
assert.equal(HUMAN_ONLY_COMMANDS[agree + 1], 'plan features');

// AC-01
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'journey-followup-'));
fs.mkdirSync(path.join(root, 'reports'));
fs.writeFileSync(path.join(root, 'reports', 'j.xml'),
  '<testsuite><testcase name="login ok"/></testsuite>');
const task = {
  id: 'task-1',
  acceptanceCriteria: ['AC-01: Log in'],
  targetFiles: [],
  acceptanceMap: {
    checks: {
      login: { run: 'node -e 0', kind: 'integration', report: { format: 'junit', path: 'reports/j.xml' } },
    },
    criteria: { 'AC-01': { evidence: [{ check: 'login', tests: ['login'] }], kind: 'integration' } },
  },
};
const result = await applyAcceptance(
  { success: true, exitCode: 0, command: 'x', stdout: '', stderr: '', durationMs: 0 },
  { cwd: root, configDir: root, timeout: 20000, acceptanceSource: 'verify' },
  task,
);
assert.ok(result.acceptance, 'acceptance report present');
const { attempts } = loadProof(root, 'task-1');
assert.equal(attempts.length, 1);
assert.equal(attempts[0].at, result.acceptance.at);

console.log('journey followup ok');
