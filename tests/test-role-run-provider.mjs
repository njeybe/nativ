// A verifier on a provider other than claude-cli fails before spawning, without a fix round.
import assert from 'node:assert/strict';
import { runRole } from '../dist/runner/role-run.js';
import { checkMilestone } from '../dist/runner/milestone-check.js';

const ok = { stdout: '{"type":"result","result":"x"}', stderr: '', code: 0 };
function spy() {
  const calls = [];
  return { calls, fn: async (c, args) => { calls.push(args); return ok; } };
}
const base = { role: 'verifier', cwd: process.cwd(), prompt: 'p' };

const s1 = spy();
const bad = await runRole({ ...base, provider: 'codex-cli', model: 'gpt-5' }, s1.fn);
assert.equal(bad.status, 'failed');
assert.match(bad.error, /roles\.verifier\.provider/);
assert.match(bad.error, /codex-cli/);
assert.match(bad.error, /only claude-cli/);
assert.equal(s1.calls.length, 0);

const s2 = spy();
await runRole({ ...base, provider: 'claude-cli', model: 'opus' }, s2.fn);
assert.equal(s2.calls[0][s2.calls[0].indexOf('--model') + 1], 'opus');

const s3 = spy();
await runRole({ ...base, provider: 'claude-cli' }, s3.fn);
assert.ok(!s3.calls[0].includes('--model'));

const s4 = spy();
await runRole(base, s4.fn);
assert.equal(s4.calls.length, 1);

const s5 = spy();
await runRole({ ...base, provider: 'claude-cli', effort: 'high' }, s5.fn);
assert.equal(s5.calls[0][s5.calls[0].indexOf('--effort') + 1], 'high');

const s6 = spy();
await runRole({ ...base, effort: null }, s6.fn);
assert.ok(!s6.calls[0].includes('--effort'));

let architectCalls = 0;
let added = 0;
let verifyCalls = 0;
const deps = {
  verify: async () => { verifyCalls++; return { failed: 0, tasks: [] }; },
  role: (input) => runRole(input, spy().fn),
  architect: async () => { architectCalls++; return '{"tasks":[]}'; },
  addTask: async () => { added++; return 't'; },
  digest: () => {},
};
const out = await checkMilestone({
  root: '.', cwd: process.cwd(), milestoneId: 'm1', tasksSummary: '', baseRef: 'main',
  branch: 'b', fixRounds: 0, checkProvider: 'codex-cli', checkModel: 'gpt-5',
}, deps);
assert.equal(out.status, 'hold');
assert.match(out.reason, /roles\.verifier\.provider/);
assert.equal(out.fixRounds, 0);
assert.equal(architectCalls, 0);
assert.equal(added, 0);
assert.equal(verifyCalls, 0, 'batch verification not run');
console.log('role run provider ok');
