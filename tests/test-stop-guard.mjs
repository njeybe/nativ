import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RECENT_MILESTONE_MS, readStopNudges, recordStopNudge, stopVerdict } from '../dist/core/hooks/stop-guard.js';

const now = Date.parse('2026-12-15T12:00:00.000Z');
const task = (id, status, extra = {}) => ({ id, title: id, status, targetFiles: [], dependencies: [], ...extra });
const milestone = (id, tasks, extra = {}) => ({ id, name: `Milestone ${id}`, status: 'in_progress', tasks, ...extra });
const facts = (milestones, extra = {}) => ({
  plan: { milestones }, claims: {}, nudged: new Set(), queueHeld: false, now, ...extra,
});
const worker = { event: 'subagent-stop', session: 's1', agent: 'a1', active: false, pm: true };
const pm = { event: 'stop', session: 's1', agent: '', active: false, pm: true };
const claimedByA1 = { t1: { session: 's1', agent: 'a1', at: '2026-12-15T11:00:00.000Z' } };

// A worker that started a task and leaves it in progress is sent back, with the ways to close it.
const open = [milestone('m1', [task('t1', 'in_progress')])];
let v = stopVerdict(worker, facts(open, { claims: claimedByA1 }));
assert.equal(v.block, true);
assert.match(v.reason, /^Task t1 is still in progress\./);
for (const cmd of ['nativ task complete t1', 'nativ task block t1', 'nativ task escalate t1', 'nativ task ask t1']) {
  assert.ok(v.reason.includes(cmd), `names ${cmd}`);
}

// Let through: waiting on its question, someone else's task, another session, already sent back, done.
const asking = [milestone('m1', [task('t1', 'in_progress', { pendingQuestion: { id: 'q', question: 'x', askedAt: '', askedBy: 'w' } })])];
assert.equal(stopVerdict(worker, facts(asking, { claims: claimedByA1 })).block, false);
assert.equal(stopVerdict(worker, facts(open, { claims: { t1: { ...claimedByA1.t1, agent: 'a2' } } })).block, false);
assert.equal(stopVerdict(worker, facts(open, { claims: { t1: { ...claimedByA1.t1, session: 's2' } } })).block, false);
assert.equal(stopVerdict({ ...worker, active: true }, facts(open, { claims: claimedByA1 })).block, false);
assert.equal(stopVerdict(worker, facts([milestone('m1', [task('t1', 'completed')])], { claims: claimedByA1 })).block, false);
assert.equal(stopVerdict(worker, { ...facts(open, { claims: claimedByA1 }), plan: null }).block, false);

// The project manager is sent back for a worker waiting on an answer; the question reads on one line.
const question = { id: 'q1', question: 'Which   table\n holds the users?', askedAt: '', askedBy: 'worker' };
const waiting = [milestone('m1', [task('t2', 'in_progress', { pendingQuestion: question })])];
v = stopVerdict(pm, facts(waiting));
assert.equal(v.block, true);
assert.ok(v.reason.includes('"Which table holds the users?"'));
assert.ok(v.reason.includes('nativ task answer t2 "<answer>" --source'));
assert.equal(stopVerdict({ ...pm, pm: false }, facts(waiting)).block, false, 'another role is not the PM');

// A stale question on a completed or dropped task does not send the project manager back.
for (const status of ['completed', 'dropped']) {
  const stale = [milestone('m1', [task('t3', status, { pendingQuestion: question })])];
  assert.equal(stopVerdict(pm, facts(stale)).block, false, `a ${status} task's question is ignored`);
}
const staleThenWaiting = [milestone('m1', [
  task('t3', 'completed', { pendingQuestion: question }),
  task('t2', 'in_progress', { pendingQuestion: question }),
])];
v = stopVerdict(pm, facts(staleThenWaiting));
assert.match(v.reason, /^A worker is waiting for your answer on t2/, 'the unfinished task still counts');

// A milestone finished in the last day is closed once: check, docs, archive.
const finishedAt = new Date(now - 60_000).toISOString();
const finished = [milestone('m1', [task('t1', 'completed', { completedAt: finishedAt }), task('t2', 'dropped')])];
v = stopVerdict(pm, facts(finished));
assert.equal(v.block, true);
assert.equal(v.nudge, 'm1');
assert.match(v.reason, /^Milestone m1 \(Milestone m1\) has every task done but is not closed\./);
assert.ok(v.reason.includes('nativ milestone archive m1 --summary'));

// Not nudged: already nudged, finished long ago, archived, all dropped, the queue closing it, still open.
const old = new Date(now - RECENT_MILESTONE_MS - 1000).toISOString();
assert.equal(stopVerdict(pm, facts(finished, { nudged: new Set(['m1']) })).block, false);
assert.equal(stopVerdict(pm, facts([milestone('m1', [task('t1', 'completed', { completedAt: old })])])).block, false);
assert.equal(stopVerdict(pm, facts([milestone('m1', [], { archived: { file: 'a.json' } })])).block, false);
assert.equal(stopVerdict(pm, facts([milestone('m1', [task('t1', 'dropped')])])).block, false);
assert.equal(stopVerdict(pm, facts(finished, { queueHeld: true })).block, false);
const halfDone = [milestone('m1', [task('t1', 'completed', { completedAt: finishedAt }), task('t2', 'pending')])];
assert.equal(stopVerdict(pm, facts(halfDone)).block, false);

// A waiting worker comes before a milestone to close.
v = stopVerdict(pm, facts([...finished, ...waiting.map((m) => ({ ...m, id: 'm2' }))]));
assert.match(v.reason, /^A worker is waiting for your answer on t2/);

// The nudge record keeps each milestone once.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-stop-guard-'));
try {
  fs.mkdirSync(path.join(root, '.nativ'));
  fs.mkdirSync(path.join(root, '.ai'));
  assert.deepEqual([...readStopNudges(root)], []);
  assert.equal(recordStopNudge(root, 'm1', finishedAt), true);
  assert.equal(recordStopNudge(root, 'm2', finishedAt), true);
  assert.deepEqual([...readStopNudges(root)].sort(), ['m1', 'm2']);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log('stop guard: ok');
