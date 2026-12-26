// nativ decide: structured fields are required and checked before the grant is consumed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runDecide } from '../dist/commands/decide.js';
import { mintGrant } from '../dist/core/grants.js';
import { proposeLearning, loadLearnings } from '../dist/core/learnings.js';
import { proposePlanChange, loadPlanChanges } from '../dist/core/plan-changes.js';
import { writeAgreement } from '../dist/core/plan-agreement.js';
import { runDecideChecks } from '../dist/core/decide-checks.js';
import { resolveState, statePath } from '../dist/modules/state/index.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-decide-fields-'));
fs.mkdirSync(path.join(root, '.ai'));
fs.mkdirSync(path.join(root, '.nativ'));
const task = (id, targetFiles) => ({
  id, title: id, description: '', assignedSubagent: 'backend', dependencies: [], targetFiles,
  status: 'pending', verificationCommand: 'true', notes: '',
});
const plan = {
  version: '1.0.0', projectName: 'demo', lastUpdated: '2026-01-01T00:00:00.000Z',
  overallStatus: 'in_progress', activeMilestoneId: 'm1',
  milestones: [{ id: 'm1', name: 'M', status: 'in_progress',
    tasks: [task('t1', ['src/a.ts']), task('t2', ['docs/b.md']), task('t9', ['src/z.ts'])] }],
};
fs.writeFileSync(path.join(root, '.ai', 'master_plan.json'), JSON.stringify(plan));
fs.writeFileSync(path.join(root, 'plan.md'), 'plan');
const home = process.cwd();
process.chdir(root);
writeAgreement(root, {
  planHash: 'h', milestoneIds: ['m1'], taskIds: { m1: ['t1', 't2'] },
  goals: [{ id: 'G1', text: 'src work', areas: ['src/**'] }], at: 'now', by: 'human',
});
const dir = statePath(resolveState(root), 'grants');
const grantKey = () => 'test-key';
const grant = (args) => mintGrant({
  dir, verb: 'decide', args, caller: 'pm', sessionId: 's', keyProvider: grantKey,
});
const good = { goal: 'G1', serves: 't1', source: 'plan:plan.md', risk: 'low', reason: 'ok' };
const refusal = (over) => runDecideChecks({ root, kind: 'lesson', decision: 'approve', ...good, ...over });

try {
  for (const flag of ['source', 'risk', 'reason']) {
    const msg = refusal({ [flag]: undefined });
    assert.ok(msg && msg.includes(`--${flag}`), `missing field refused: ${flag}`);
  }
  const bare = { source: good.source, risk: good.risk, reason: good.reason };
  const lessonOnly = (over) => runDecideChecks({
    root, kind: 'lesson', decision: 'approve', ...bare, ...over,
  });
  assert.equal(lessonOnly({}), null, 'a lesson needs only source, risk and reason');
  for (const flag of ['source', 'risk', 'reason']) {
    assert.equal(lessonOnly({ [flag]: '' }), `decide needs --${flag} (all of: --source --risk --reason).`);
  }
  assert.ok(lessonOnly({ goal: 'G9' }), 'a lesson with a goal outside the agreement is refused');
  assert.ok(lessonOnly({ goal: 'G1', serves: 't9' }), 'a lesson with a task outside the agreement');
  const planChange = (over) => runDecideChecks({
    root, kind: 'plan-change', decision: 'approve', ...good, ...over,
  });
  const planMsg = planChange({ goal: undefined });
  assert.equal(planMsg, 'decide needs --goal (all of: --goal --serves --source --risk --reason).');
  assert.ok(planChange({ serves: undefined })?.includes('--serves'), 'plan-change needs serves');
  assert.equal(refusal({}), null, 'complete fields pass');
  assert.ok(refusal({ goal: 'G9' }), 'unknown goal');
  assert.ok(refusal({ serves: 't2' }), 'files outside areas');
  assert.ok(refusal({ serves: 't9' }), 'task not agreed');
  assert.ok(refusal({ source: 'plan:nope.md' }), 'source must resolve');
  assert.ok(refusal({ risk: 'high' }), 'risk high');
  assert.ok(refusal({ reason: 'skip the checks' }), 'loosening text');
  const gate = () => 'gate says no';
  assert.equal(runDecideChecks({ root, kind: 'lesson', decision: 'approve', ...good }, [gate]), 'gate says no');

  const l = proposeLearning(root, { insight: 'one' });
  grant(`lesson ${l.id} approve`);
  const errs = [];
  const orig = console.error;
  console.error = (m) => errs.push(String(m));
  await runDecide('lesson', l.id, 'approve', { grantKey });
  console.error = orig;
  process.exitCode = 0;
  const missingSource = 'decide needs --source (all of: --source --risk --reason).';
  assert.ok(errs.join(' ').includes(missingSource), 'an injected grant key still runs the checks');
  assert.equal(loadLearnings(root).learnings.find((x) => x.id === l.id).status, 'proposed');
  errs.length = 0;
  console.error = (m) => errs.push(String(m));
  await runDecide('lesson', l.id, 'approve', { grantKey, ...good, risk: 'high' });
  console.error = orig;
  process.exitCode = 0;
  assert.ok(errs.join(' ').includes('risk'), 'refusal printed');
  assert.equal(loadLearnings(root).learnings.find((x) => x.id === l.id).status, 'proposed');

  const pc = proposePlanChange(root, {
    taskId: 't1', verificationCommand: 'true || echo', reason: 'r',
  });
  grant(`plan-change ${pc.id} approve`);
  console.error = (m) => errs.push(String(m));
  await runDecide('plan-change', pc.id, 'approve', { grantKey, ...good });
  console.error = orig;
  process.exitCode = 0;
  assert.equal(loadPlanChanges(root).changes.find((c) => c.id === pc.id).status, 'proposed',
    'pre-check leaves grant unused');
  const again = await runDecide('lesson', l.id, 'approve', { grantKey, ...good });
  void again;
  assert.equal(loadLearnings(root).learnings.find((x) => x.id === l.id).status, 'approved',
    'grant minted earlier was still unused');
  process.exitCode = 0;
  console.log('test-decide-fields: ok');
} finally {
  process.chdir(home);
  fs.rmSync(root, { recursive: true, force: true });
}
