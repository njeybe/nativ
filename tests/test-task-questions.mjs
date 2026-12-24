import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { askQuestion, answerQuestion, readAnswers } from '../dist/core/questions.js';
import { runTaskAnswer } from '../dist/commands/task/task-ask.js';
import { mintGrant } from '../dist/core/grants.js';
import { completeTask } from '../dist/app/task-complete.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'questions-'));
fs.mkdirSync(path.join(root, '.ai'));
const planFile = path.join(root, '.ai', 'master_plan.json');
const task = (id) => ({
  id, title: id, description: '', assignedSubagent: 'backend', dependencies: [], targetFiles: [],
  status: 'in_progress', claimedBy: 'w1', claimedAt: new Date().toISOString(), verificationCommand: '',
});
const plan = {
  version: '1.0.0', projectName: 'q', lastUpdated: '', overallStatus: 'in_progress',
  activeMilestoneId: 'm1', milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [task('t1'), task('t2')] }],
};
fs.writeFileSync(planFile, JSON.stringify(plan));
const getTask = (id) => JSON.parse(fs.readFileSync(planFile, 'utf8')).milestones[0].tasks.find((t) => t.id === id);

// ask sets pendingQuestion
const asked = await askQuestion(root, 't1', 'Which table?', 'w1');
assert.equal(asked.ok, true);
const t1 = getTask('t1');
assert.equal(t1.pendingQuestion.question, 'Which table?');
assert.equal(t1.pendingQuestion.askedBy, 'w1');
assert.ok(t1.pendingQuestion.id && t1.pendingQuestion.askedAt);
assert.equal(t1.status, 'in_progress');
assert.equal(t1.claimedBy, 'w1');

// question limits
assert.equal((await askQuestion(root, 't2', 'x'.repeat(501), 'w1')).ok, false);
assert.equal((await askQuestion(root, 't2', 'use password=hunter2secret now', 'w1')).ok, false);
assert.equal(getTask('t2').pendingQuestion, undefined);

// no question no answer
const none = await answerQuestion(root, 't2', 'yes', 'user', 'pm');
assert.equal(none.ok, false);

// answer clears and stores
const ans = await answerQuestion(root, 't1', 'the users table', 'user', 'pm');
assert.equal(ans.ok, true);
assert.equal(getTask('t1').pendingQuestion, undefined);
const stored = readAnswers(root, 't1');
assert.equal(stored.length, 1);
assert.equal(stored[0].answer, 'the users table');
assert.equal(stored[0].question, 'Which table?');
assert.equal(stored[0].taskId, 't1');
assert.equal(stored[0].answeredBy, 'pm');

// readAnswers per task
await askQuestion(root, 't2', 'Other?', 'w1');
await answerQuestion(root, 't2', 'fine', 'user', 'pm');
assert.equal(readAnswers(root, 't1').length, 1);
assert.equal(readAnswers(root, 't2').length, 1);
assert.equal(readAnswers(root, 't9').length, 0);

// the command refuses without a grant and works with one
await askQuestion(root, 't1', 'Again?', 'w1');
const key = () => 'k';
const grantDir = path.join(root, '.nativ', 'grants');
const refused = await runTaskAnswer('t1', 'ok', root, { keyProvider: key, args: 't1 ok' });
assert.equal(refused, null);
assert.ok(getTask('t1').pendingQuestion);
mintGrant({ dir: grantDir, verb: 'task answer', args: 't1 ok', keyProvider: key, caller: 'pm', sessionId: 's' });
const noSource = await runTaskAnswer('t1', 'ok', root, { keyProvider: key, args: 't1 ok' });
assert.equal(noSource, null);
assert.ok(getTask('t1').pendingQuestion);
fs.writeFileSync(path.join(root, 'notes.md'), 'decision');
const source = 'plan:notes.md';
const okRun = await runTaskAnswer('t1', 'ok', root, { keyProvider: key, args: 't1 ok', source });
assert.ok(okRun);
assert.equal(getTask('t1').pendingQuestion, undefined);

// completing a task with an open question clears the question
const doneRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'questions-done-'));
fs.mkdirSync(path.join(doneRoot, '.ai'));
const donePlan = {
  version: '1.0.0', projectName: 'q', lastUpdated: '', overallStatus: 'in_progress',
  activeMilestoneId: 'm1',
  milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [{
    id: 'd1', title: 'd1', description: '', assignedSubagent: 'backend', dependencies: [],
    targetFiles: [], status: 'in_progress', verificationCommand: 'node -e "process.exit(0)"',
    pendingQuestion: { id: 'q9', question: 'Still open?', askedAt: '', askedBy: 'w1' },
  }] }],
};
fs.writeFileSync(path.join(doneRoot, '.ai', 'master_plan.json'), JSON.stringify(donePlan));
const completed = await completeTask({ taskId: 'd1', root: doneRoot, isolation: 'none' });
assert.equal(completed.ok, true, JSON.stringify(completed));
const doneTask = JSON.parse(fs.readFileSync(path.join(doneRoot, '.ai', 'master_plan.json'), 'utf8'))
  .milestones[0].tasks[0];
assert.equal(doneTask.status, 'completed');
assert.equal(doneTask.pendingQuestion, undefined);
fs.rmSync(doneRoot, { recursive: true, force: true });

fs.rmSync(root, { recursive: true, force: true });
console.log('task questions ok');
