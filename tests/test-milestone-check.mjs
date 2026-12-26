import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseVerdict, checkMilestone, NO_VERDICT_SUMMARY } from '../dist/runner/milestone-check.js';
import { settingsWrite } from '../src/modules/settings/index.ts';

const ok = { failed: 0, tasks: [] };
const bad = { failed: 1, tasks: [{ taskId: 't1', result: { success: false, command: 'x', exitCode: 1 } }] };
const pass = 'report\nVERDICT {"verdict":"pass","summary":"fine","findings":[]}';
const failV = 'VERDICT {"verdict":"fail","summary":"bad",'
  + '"findings":[{"taskId":"t1","kind":"defect","severity":"high"}]}';
const task = {
  title: 'Fix', description: 'd', assignedSubagent: 'backend', targetFiles: ['src/a.ts'],
  verificationCommand: 'npm test', acceptanceCriteria: ['ok'], complexity: 'simple',
};

function make(batch, role, proposed = [task]) {
  const digests = [];
  const deps = {
    verify: async () => batch,
    role: async () => role,
    architect: async () => JSON.stringify({ tasks: proposed }),
    addTask: async () => `task-${digests.length + 90}`,
    digest: (_root, entry) => digests.push(entry),
  };
  return { deps, digests };
}

function opts(fixRounds = 0) {
  return {
    root: '.', cwd: '.', milestoneId: 'm1', tasksSummary: '', baseRef: 'a', branch: 'b', fixRounds,
  };
}

assert.equal(parseVerdict(pass).verdict, 'pass');
assert.equal(parseVerdict(failV).findings.length, 1);
const garbage = [
  '',
  'VERDICT nope',
  'VERDICT {"verdict":"maybe","summary":"x","findings":[]}',
  'VERDICT {"verdict":"pass","summary":"x"}',
];
for (const text of garbage) {
  const v = parseVerdict(text);
  assert.equal(v.verdict, 'fail');
  assert.equal(v.summary, NO_VERDICT_SUMMARY);
}

let r = make(ok, { status: 'done', text: pass });
assert.equal((await checkMilestone(opts(), r.deps)).status, 'pass');

r = make(ok, { status: 'done', text: 'garbage' });
let out = await checkMilestone(opts(), r.deps);
assert.equal(out.status, 'fixing');
assert.equal(out.fixRounds, 1);
assert.equal(r.digests.length, 1);
assert.equal(r.digests[0].kind, 'task_add');

r = make(bad, { status: 'done', text: pass });
assert.equal((await checkMilestone(opts(), r.deps)).status, 'fixing');

out = await checkMilestone(opts(1), make(bad, { status: 'done', text: failV }).deps);
assert.equal(out.status, 'hold');

r = make(bad, { status: 'done', text: failV }, [{ ...task, targetFiles: ['.ai/x.json'] }]);
out = await checkMilestone(opts(), r.deps);
assert.equal(out.status, 'hold');
assert.equal(r.digests.length, 0);

out = await checkMilestone(opts(), make(bad, { status: 'limited', resumeAt: 5 }).deps);
assert.deepEqual([out.status, out.resumeAt], ['paused', 5]);

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'milestone-effort-'));
fs.mkdirSync(path.join(root, '.ai'));
settingsWrite.mutateProjectConfig(root, (c) => {
  c.roles = { verifier: { provider: 'claude-cli', model: 'opus', effort: 'high' } };
});
const seen = [];
const effortDeps = {
  ...make(ok, { status: 'done', text: pass }).deps,
  role: async (input) => { seen.push(input); return { status: 'done', text: pass }; },
};
await checkMilestone({ ...opts(), root, cwd: root }, effortDeps);
assert.equal(seen[0].effort, 'high');
console.log('milestone-check ok');
