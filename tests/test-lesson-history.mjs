import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { approvalBaseline, baselineReader } from '../src/modules/governance/index.ts';
import { UNKNOWN_BASELINE } from '../src/modules/learning/index.ts';
import { ROLLUP_VERSION, rollupPath } from '../src/modules/insights/index.ts';
import { resolveState, statePath } from '../src/modules/state/index.ts';
import { eventsDir, segmentName } from '../src/core/activity/event-log.ts';

const BEFORE = '2026-02-01T00:00:00Z';
const JAN = '2026-01-10T00:00:00Z';
const LATE = '2026-03-01T00:00:00Z';
const AFTER_LATE = '2026-03-02T00:00:00Z';

const task = (id, assignedSubagent, targetFiles) => ({ id, assignedSubagent, targetFiles, status: 'completed' });

const score = (taskId, milestoneId, at, firstTry) => ({
  taskId,
  milestoneId,
  doer: { role: 'nativ:worker', model: null, lane: null },
  attempts: [{ at, pass: firstTry }],
  firstTry,
});

const archivedMilestone = (id, taskIds) => ({
  id,
  name: id,
  status: 'completed',
  tasks: [],
  archived: {
    summary: 's', commit: null, check: 'c', archivedAt: JAN, taskCount: taskIds.length, taskIds,
    file: `.ai/archive/${id}.json`,
  },
});

// Writes a plan, archive files and a scorecard rollup; the rollup's doers are nativ:worker.
function project({ milestones, archives = {}, scores }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-lesson-history-'));
  fs.mkdirSync(path.join(root, '.ai'));
  const state = resolveState(root);
  const planFile = statePath(state, 'plan');
  const archiveDir = statePath(state, 'archiveDir');
  fs.mkdirSync(path.dirname(planFile), { recursive: true });
  fs.mkdirSync(archiveDir, { recursive: true });
  if (milestones) {
    fs.writeFileSync(planFile, JSON.stringify({ projectName: 'p', activeMilestoneId: 'm2', milestones }));
  }
  for (const [id, body] of Object.entries(archives)) {
    fs.writeFileSync(path.join(archiveDir, `${id}.json`), body);
  }
  const tasks = Object.fromEntries(scores.map((s) => [s.taskId, s]));
  fs.mkdirSync(path.dirname(rollupPath(root)), { recursive: true });
  fs.writeFileSync(rollupPath(root), JSON.stringify({ v: ROLLUP_VERSION, coveredThrough: null, tasks }));
  return root;
}

// Archived m1: five backend tasks (3 first-try passes) and one late backend task.
// Archived m2: five frontend tasks, all first-try passes.
const archivedBackend = [
  task('b1', 'backend', ['src/core/b1.ts']),
  task('b2', 'backend', ['src/core/b2.ts']),
  task('b3', 'backend', ['src/core/b3.ts']),
  task('b4', 'backend', ['src/core/b4.ts']),
  task('b5', 'backend', ['src/core/b5.ts']),
  task('b6', 'backend', ['src/core/b6.ts']),
];
const archivedFrontend = ['f1', 'f2', 'f3', 'f4', 'f5'].map((id) => task(id, 'frontend', [`src/ui/${id}.tsx`]));
const mainProject = () => project({
  milestones: [
    archivedMilestone('m1', archivedBackend.map((t) => t.id)),
    archivedMilestone('m2', archivedFrontend.map((t) => t.id)),
  ],
  archives: {
    m1: JSON.stringify({ id: 'm1', tasks: archivedBackend }),
    m2: JSON.stringify({ id: 'm2', tasks: archivedFrontend }),
  },
  scores: [
    score('b1', 'm1', JAN, true),
    score('b2', 'm1', JAN, true),
    score('b3', 'm1', JAN, true),
    score('b4', 'm1', JAN, false),
    score('b5', 'm1', JAN, false),
    score('b6', 'm1', LATE, false),
    ...archivedFrontend.map((t) => score(t.id, 'm2', JAN, true)),
  ],
});

const root = mainProject();
const read = baselineReader(root);

// A role matches its archived tasks only; the frontend tasks are left out.
assert.deepEqual(read({ role: 'backend', files: [] }, BEFORE), { rate: 0.6, tasks: 5 });
assert.deepEqual(read({ role: 'backend-agent', files: [] }, BEFORE), { rate: 0.6, tasks: 5 }, 'alias is canonical');
assert.deepEqual(read({ role: 'frontend', files: [] }, BEFORE), { rate: 1, tasks: 5 });

// Target files of archived tasks decide the match when the lesson has no role.
assert.deepEqual(read({ files: ['src/ui/button.tsx'] }, BEFORE), { rate: 1, tasks: 5 });

// No role and no files: every earlier task counts; the late backend task is not one of them.
assert.deepEqual(read({}, BEFORE), { rate: 0.8, tasks: 10 });

// A task finished at or after `before` is left out; once `before` is later, it counts.
assert.deepEqual(read({ role: 'backend', files: [] }, LATE), { rate: 0.6, tasks: 5 });
assert.deepEqual(read({ role: 'backend', files: [] }, AFTER_LATE), { rate: 0.5, tasks: 6 });

// Fewer than five earlier tasks is unknown, not 0.
const few = project({
  milestones: [archivedMilestone('m1', ['b1', 'b2', 'b3', 'b4'])],
  archives: { m1: JSON.stringify({ id: 'm1', tasks: archivedBackend.slice(0, 4) }) },
  scores: ['b1', 'b2', 'b3', 'b4'].map((id) => score(id, 'm1', JAN, true)),
});
assert.deepEqual(baselineReader(few)({ role: 'backend', files: [] }, BEFORE), { rate: null, tasks: 4 });

// No plan means no earlier tasks.
const noPlan = project({ milestones: null, scores: [] });
assert.deepEqual(baselineReader(noPlan)({}, BEFORE), { rate: null, tasks: 0 });

// A missing archive file: its tasks have no role or files, so only a lesson with neither counts them.
const missing = project({
  milestones: [
    archivedMilestone('m1', archivedBackend.map((t) => t.id)),
    archivedMilestone('m3', ['c1', 'c2', 'c3', 'c4', 'c5']),
  ],
  archives: { m1: JSON.stringify({ id: 'm1', tasks: archivedBackend }) },
  scores: [
    ...archivedBackend.slice(0, 5).map((t, i) => score(t.id, 'm1', JAN, i < 3)),
    ...['c1', 'c2', 'c3', 'c4', 'c5'].map((id) => score(id, 'm3', JAN, true)),
  ],
});
assert.deepEqual(baselineReader(missing)({ role: 'backend', files: [] }, BEFORE), { rate: 0.6, tasks: 5 });
assert.deepEqual(baselineReader(missing)({}, BEFORE), { rate: 0.8, tasks: 10 });

// A broken archive is reported once on stderr, then its tasks count as unknown; the reader is reused.
const broken = project({
  milestones: [
    archivedMilestone('m1', archivedBackend.map((t) => t.id)),
    archivedMilestone('m4', ['d1', 'd2', 'd3', 'd4', 'd5']),
  ],
  archives: { m1: JSON.stringify({ id: 'm1', tasks: archivedBackend }), m4: '{"tasks": [' },
  scores: [
    ...archivedBackend.slice(0, 5).map((t, i) => score(t.id, 'm1', JAN, i < 3)),
    ...['d1', 'd2', 'd3', 'd4', 'd5'].map((id) => score(id, 'm4', JAN, true)),
  ],
});
const writes = [];
const originalWrite = process.stderr.write.bind(process.stderr);
process.stderr.write = (chunk) => {
  writes.push(String(chunk));
  return true;
};
try {
  const readBroken = baselineReader(broken);
  assert.deepEqual(readBroken({}, BEFORE), { rate: 0.8, tasks: 10 });
  assert.deepEqual(readBroken({}, BEFORE), { rate: 0.8, tasks: 10 });
} finally {
  process.stderr.write = originalWrite;
}
assert.equal(writes.filter((line) => line.includes('m4')).length, 1, 'the broken archive is reported once');

// Collects what one callback writes to stderr.
function captureStderr(fn) {
  const lines = [];
  const originalWrite = process.stderr.write.bind(process.stderr);
  process.stderr.write = (chunk) => {
    lines.push(String(chunk));
    return true;
  };
  try {
    fn();
  } finally {
    process.stderr.write = originalWrite;
  }
  return lines;
}

// An approval whose reader throws is stored as unknown, with one stderr line naming the lesson.
const throwing = () => {
  throw new Error('event log cannot be read');
};
const thrown = captureStderr(() => {
  assert.deepEqual(approvalBaseline({ id: 'L1', role: 'backend', files: [] }, throwing), UNKNOWN_BASELINE);
});
assert.equal(thrown.length, 1, 'one stderr line');
assert.ok(thrown[0].includes('L1') && thrown[0].includes('event log cannot be read'));

// A learned rule has no baseline, so the reader is never called.
let calls = 0;
const counting = () => {
  calls += 1;
  return { rate: 1, tasks: 5 };
};
const rule = { id: 'R1', role: 'backend', files: [], rule: { id: 'r' } };
assert.deepEqual(approvalBaseline(rule, counting), UNKNOWN_BASELINE);
assert.equal(calls, 0, 'a rule lesson reads nothing');
assert.deepEqual(approvalBaseline({ id: 'L2', role: 'backend', files: [] }, counting), { rate: 1, tasks: 5 });
assert.equal(calls, 1);

// An unreadable event log keeps baselineReader throwing, so recalculating older lessons stops;
// an approval over the same log is stored as unknown. Opening the segment fails on every OS,
// so the test does not depend on how a folder's size is reported.
const unreadable = mainProject();
const evDir = eventsDir(unreadable);
fs.mkdirSync(evDir, { recursive: true });
const segment = path.join(evDir, segmentName(new Date(JAN), 0));
fs.writeFileSync(segment, 'unreadable\n');
const originalOpenSync = fs.openSync;
fs.openSync = (file, ...rest) => {
  if (path.resolve(String(file)) === path.resolve(segment)) {
    const error = new Error(`EACCES: permission denied, open '${segment}'`);
    error.code = 'EACCES';
    throw error;
  }
  return originalOpenSync(file, ...rest);
};
try {
  assert.throws(() => baselineReader(unreadable)({ role: 'backend', files: [] }, BEFORE));
  const unreadableLines = captureStderr(() => {
    const read = baselineReader(unreadable);
    assert.deepEqual(approvalBaseline({ id: 'L3', role: 'backend', files: [] }, read), UNKNOWN_BASELINE);
  });
  assert.equal(unreadableLines.length, 1, 'one stderr line for the unreadable log');
} finally {
  fs.openSync = originalOpenSync;
}

console.log('lesson history ok');
