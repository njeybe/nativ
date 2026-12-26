// The playbook and session context leave out parts that are off.
import assert from 'node:assert/strict';
import { PM_PLAYBOOK, buildPlaybook } from '../dist/core/setup/pm-playbook.js';

assert.equal(buildPlaybook(), PM_PLAYBOOK, 'unset parts keep the text');
const all = ['contracts', 'db', 'studio', 'queue', 'roles', 'review', 'design', 'style', 'evals'];
assert.equal(buildPlaybook(all), PM_PLAYBOOK, 'every part on keeps the text');

const noQueue = buildPlaybook(all.filter((p) => p !== 'queue'));
assert.ok(!noQueue.includes('## Queue mode'), 'queue section left out');
assert.ok(!noQueue.includes('nativ run --detach'), 'no queue commands');
assert.ok(noQueue.includes('## Finished milestones'), 'next section kept');

const noReview = buildPlaybook(all.filter((p) => p !== 'review'));
assert.ok(!noReview.includes('nativ review'), 'review mentions left out');
assert.ok(noReview.includes('nativ task escalate'), 'escalate kept');
console.log('session parts ok');
