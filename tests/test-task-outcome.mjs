import assert from 'node:assert/strict';
import { checkOutcomeText, checkExpectedAt, outcomeFrom, describeOutcomeErrors }
  from '../src/core/explain/format.ts';
import { validateMasterPlanTask } from '../src/scanner/types.ts';
import { blockTask } from '../src/app/task-block.ts';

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

console.log('task outcome checks passed');
