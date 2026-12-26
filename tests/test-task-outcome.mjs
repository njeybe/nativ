import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkOutcomeText, checkExpectedAt, outcomeFrom, describeOutcomeErrors }
  from '../src/core/explain/format.ts';
import { validateMasterPlanTask } from '../src/scanner/types.ts';
import { blockTask } from '../src/app/task-block.ts';
import { addTask, completeTask } from '../src/app/index.ts';
import { loadProof } from '../src/core/acceptance/proof-store.ts';

const fieldsOf = (errors) => errors.map((e) => e.field);

// Plain text passes; code-like text is refused with what to write.
assert.deepEqual(checkOutcomeText('title', 'Shoppers can see pickup hours'), []);
assert.deepEqual(checkOutcomeText('title', undefined), []);
assert.deepEqual(fieldsOf(checkOutcomeText('title', '   ')), ['title']);
assert.deepEqual(fieldsOf(checkOutcomeText('result', 'Wrote the pickupHours helper')), ['result']);
assert.deepEqual(fieldsOf(checkOutcomeText('problem', 'See src/app/cart.ts for the bug')), ['problem']);
assert.deepEqual(fieldsOf(checkOutcomeText('problem', 'The gate passed with task-12')), ['problem']);
assert.deepEqual(fieldsOf(checkOutcomeText('title', 'x'.repeat(121))), ['title']);
assert.match(describeOutcomeErrors(checkOutcomeText('result', 'Run the regex')), /^result: /);

// A date is accepted only when the team gave a real YYYY-MM-DD day; nothing is computed.
assert.deepEqual(checkExpectedAt(undefined), []);
assert.deepEqual(checkExpectedAt('2027-03-01'), []);
assert.deepEqual(fieldsOf(checkExpectedAt('2027-02-30')), ['expectedAt']);
assert.deepEqual(fieldsOf(checkExpectedAt('next week')), ['expectedAt']);
assert.deepEqual(fieldsOf(checkExpectedAt('2027/03/01')), ['expectedAt']);

const oldTask = {
  id: 'task-1', title: 'Old', description: '', assignedSubagent: 'backend', dependencies: [],
  targetFiles: [], status: 'pending', verificationCommand: 'node -e 1',
};
assert.deepEqual(validateMasterPlanTask(oldTask), []);
assert.deepEqual(validateMasterPlanTask({ ...oldTask, outcome: { expectedAt: '2027-03-01' } }), []);
assert.ok(validateMasterPlanTask({ ...oldTask, outcome: { expectedAt: 'soon' } }).length > 0);
assert.ok(validateMasterPlanTask({ ...oldTask, outcome: { title: 3 } }).length > 0);
assert.ok(validateMasterPlanTask({ ...oldTask, outcome: 'nope' }).length > 0);

// Empty fields are dropped, so no empty outcome object is stored.
assert.equal(outcomeFrom({ title: undefined, expectedAt: undefined }), undefined);
assert.deepEqual(outcomeFrom({ title: 'Shoppers can see pickup hours', expectedAt: undefined }), {
  title: 'Shoppers can see pickup hours',
});

// A bad problem text is refused before any plan is read or written.
const refusal = await blockTask({
  taskId: 'task-1', reason: 'gate failed', root: process.cwd(), problem: 'The regex in src/app/cart.ts breaks',
});
assert.equal(refusal.ok, false);
assert.equal(refusal.code, 'invalid_outcome');
assert.match(refusal.reason, /^problem: /);

/** A project with one in-progress task whose check writes a marker file when it runs. */
function makeOutcomeProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-task-outcome-'));
  fs.mkdirSync(path.join(dir, '.ai'));
  const plan = {
    version: '1.0.0', projectName: 'outcome', lastUpdated: 'x', overallStatus: 'in_progress',
    activeMilestoneId: 'm1',
    milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [{
      ...oldTask, id: 'task-01', status: 'in_progress',
      verificationCommand: `node -e "require('fs').writeFileSync('check-ran.txt', 'x')"`,
    }] }],
  };
  fs.writeFileSync(path.join(dir, '.ai', 'master_plan.json'), JSON.stringify(plan, null, 2));
  return dir;
}

const readTasks = (dir) => JSON.parse(fs.readFileSync(path.join(dir, '.ai', 'master_plan.json'), 'utf8'))
  .milestones[0].tasks;

// A refused --result costs no attempt: the task stays in progress and no check runs.
const resultDir = makeOutcomeProject();
const badResult = await completeTask({
  taskId: 'task-01', root: resultDir, result: 'Wrote the pickupHours helper',
});
assert.equal(badResult.ok, false);
assert.equal(badResult.code, 'invalid_outcome');
assert.match(badResult.reason, /^result: /);
assert.equal(readTasks(resultDir)[0].status, 'in_progress');
assert.equal(fs.existsSync(path.join(resultDir, 'check-ran.txt')), false, 'the check did not run');
assert.equal(loadProof(resultDir, 'task-01').attempts.length, 0, 'no attempt is counted');

// A refused add writes nothing: bad --outcome, bad --expected and --milestone-outcome without a new milestone.
const addDir = makeOutcomeProject();
const noCheck = () => null;
const refusals = [
  [{ outcome: 'Wrote the pickupHours helper' }, 'INVALID_OUTCOME', 'title: '],
  [{ expected: '2027-02-30' }, 'INVALID_OUTCOME', 'expectedAt: '],
  [{ milestoneOutcome: 'Shoppers can see pickup hours' }, 'MILESTONE_OUTCOME_NEEDS_NEW', '--new-milestone'],
];
for (const [options, code, fragment] of refusals) {
  const added = await addTask({ title: 'New', root: addDir, options }, { planCheck: noCheck });
  assert.equal(added.ok, false);
  assert.equal(added.code, code);
  assert.ok(added.message.includes(fragment), `the refusal names ${fragment}`);
  assert.equal(readTasks(addDir).length, 1, `refused add writes nothing for ${JSON.stringify(options)}`);
}

console.log('task outcome checks passed');
