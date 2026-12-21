import { testHome } from './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { settingsWrite } from '../dist/modules/settings/index.js';
import { checkMilestone, milestoneRules, defaultCheckDeps } from '../dist/runner/milestone-check.js';

const cwd = fs.mkdtempSync(path.join(testHome, 'branch-'));
const config = settingsWrite.projectConfigPath(cwd);
fs.mkdirSync(path.dirname(config), { recursive: true });
fs.mkdirSync(path.join(cwd, 'src'));
fs.writeFileSync(path.join(cwd, 'src/user.ts'), "import pg from 'pg';\n");
const rule = {
  id: 'NATIV-ARCH-001', mode: 'block', check: 'imports', files: ['src/'], forbid: ['pg'],
  reason: 'Only models may import pg.', fix: 'Use the user model.',
};
const warning = { ...rule, id: 'NATIV-ARCH-002', mode: 'warn' };
fs.writeFileSync(config, JSON.stringify({ rules: [rule, warning] }));
const line = (r) => `project rule: ${r.id} src/user.ts:1 imports pg. ${r.reason} ${r.fix}`;
const findings = { blocking: [line(rule)], warnings: [line(warning)] };
assert.equal(defaultCheckDeps(cwd).rules, milestoneRules);
assert.deepEqual(await milestoneRules(cwd), findings);

const options = {
  root: testHome, cwd, milestoneId: 'm1', tasksSummary: 'User', baseRef: 'main', branch: 'm1', fixRounds: 0,
};
async function check(rules) {
  const calls = [];
  const outcome = await checkMilestone(options, {
    rules,
    verify: async () => ({ failed: 0, tasks: [] }),
    judge: async () => { calls.push('judge'); },
    role: async ({ prompt }) => {
      calls.push(prompt);
      return { status: 'done', text: 'VERDICT {"verdict":"pass","summary":"ok","findings":[]}' };
    },
    architect: async (prompt) => {
      calls.push(prompt);
      return JSON.stringify({ tasks: [{
        title: 'Fix import', assignedSubagent: 'backend', targetFiles: ['src/user.ts'], verificationCommand: 'npm test',
      }] });
    },
    addTask: async () => 'fix',
    digest() {},
  });
  return { outcome, calls };
}

const plain = await check();
assert.equal(plain.outcome.status, 'pass');
assert.equal(plain.calls.length, 2);
assert.ok(!plain.calls[1].includes('Project rule findings'));
assert.deepEqual(await check(async () => ({ blocking: [], warnings: [] })), plain);
const warned = await check(async () => ({ blocking: [], warnings: findings.warnings }));
assert.equal(warned.outcome.status, 'pass');
assert.ok(warned.calls[1].includes('Project rule findings found by nativ:\n' + line(warning)));
const failed = await check(milestoneRules);
assert.equal(failed.outcome.status, 'fixing');
assert.ok(failed.calls[2].includes(line(rule)));
assert.ok(!failed.calls[2].includes(line(warning)));
const held = await check(async () => { throw new Error('bad baseline'); });
assert.deepEqual(held.outcome, { status: 'hold', reason: 'Project rules could not run: bad baseline', fixRounds: 0 });
assert.deepEqual(held.calls, []);
console.log('test-milestone-rules: ok');
