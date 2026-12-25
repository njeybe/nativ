import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  proposeLearning, decideLearning, loadLearnings, learningsPath, recalculateBaselines, retireCandidates,
} from '../src/modules/learning/index.ts';
import { expireLessons } from '../src/app/lesson-mining.ts';
import { ROLLUP_VERSION, rollupPath } from '../src/modules/insights/index.ts';
import { resolveState, statePath } from '../src/modules/state/index.ts';

const DAY = 86400000;
const JAN = '2026-01-10T00:00:00Z';
const FEB = '2026-02-01T00:00:00Z';
const MAR = '2026-03-01T00:00:00Z';

const task = (id, firstTry, at) => ({ id, firstTry, at });
const score = (t) => ({
  taskId: t.id,
  milestoneId: 'm1',
  doer: { role: 'nativ:worker', model: null, lane: null },
  attempts: [{ at: t.at, pass: t.firstTry }],
  firstTry: t.firstTry,
});

// One archived backend milestone holding the given tasks, with its first-try results in the rollup.
function makeProject(tasks) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lesson-recalculate-'));
  fs.mkdirSync(path.join(root, '.ai'));
  fs.mkdirSync(path.join(root, '.nativ'));
  const state = resolveState(root);
  const planFile = statePath(state, 'plan');
  const archiveDir = statePath(state, 'archiveDir');
  fs.mkdirSync(path.dirname(planFile), { recursive: true });
  fs.mkdirSync(archiveDir, { recursive: true });
  const milestone = {
    id: 'm1',
    name: 'm1',
    status: 'completed',
    tasks: [],
    archived: {
      summary: 's', commit: null, check: 'c', archivedAt: JAN, taskCount: tasks.length,
      taskIds: tasks.map((t) => t.id), file: '.ai/archive/m1.json',
    },
  };
  fs.writeFileSync(planFile, JSON.stringify({
    projectName: 'demo', activeMilestoneId: 'm2', milestones: [milestone],
  }));
  fs.writeFileSync(path.join(archiveDir, 'm1.json'), JSON.stringify({
    id: 'm1',
    tasks: tasks.map((t) => ({
      id: t.id, assignedSubagent: 'backend', targetFiles: [`src/core/${t.id}.ts`], status: 'completed',
    })),
  }));
  fs.mkdirSync(path.dirname(rollupPath(root)), { recursive: true });
  const rollup = Object.fromEntries(tasks.map((t) => [t.id, score(t)]));
  fs.writeFileSync(rollupPath(root), JSON.stringify({ v: ROLLUP_VERSION, coveredThrough: null, tasks: rollup }));
  return root;
}

// Five backend tasks before February, four passed first try (80%); two failures in March do not count.
const history = [
  task('h1', true, JAN),
  task('h2', true, JAN),
  task('h3', true, JAN),
  task('h4', true, JAN),
  task('h5', false, JAN),
  task('late1', false, MAR),
  task('late2', false, MAR),
];

const root = makeProject(history);
const file = learningsPath(root);

const approve = (insight) => {
  const id = proposeLearning(root, { insight, role: 'backend' }).id;
  decideLearning(root, id, 'approved');
  return id;
};

// Edits the stored effect the way a lesson approved before baselines were recorded looks.
const editEffect = (projectRoot, id, change) => {
  const doc = JSON.parse(fs.readFileSync(learningsPath(projectRoot), 'utf8'));
  change(doc.learnings.find((x) => x.id === id).effect);
  fs.writeFileSync(learningsPath(projectRoot), JSON.stringify(doc));
};
const legacyEffect = ({ decidedAt, lastDeliveredAt }) => (e) => {
  delete e.baselineTasks;
  e.firstTryBaseline = 0;
  e.deliveries = 20;
  e.firstTryWith = 0.5;
  e.decidedAt = decidedAt;
  e.lastDeliveredAt = lastDeliveredAt;
};
const stored = (id) => loadLearnings(root).learnings.find((x) => x.id === id);

const now = new Date().toISOString();
const noGain = approve('legacy with no gain');
const stale = approve('legacy gone stale');
const fresh = approve('approved after the fix');
editEffect(root, noGain, legacyEffect({ decidedAt: FEB, lastDeliveredAt: now }));
editEffect(root, stale, legacyEffect({
  decidedAt: FEB, lastDeliveredAt: new Date(Date.now() - 61 * DAY).toISOString(),
}));
editEffect(root, fresh, (e) => {
  e.baselineTasks = 5;
  e.firstTryBaseline = 0.8;
  e.deliveries = 10;
  e.firstTryWith = 0.5;
  e.lastDeliveredAt = now;
});

// Legacy lessons are judged on the tasks finished before their approval, then never expire for no gain.
assert.equal(expireLessons(root, Date.now()), 2, 'the stale legacy and the approved-after-fix lessons expire');
assert.equal(stored(noGain).status, 'approved', 'a legacy lesson with no gain stays approved');
assert.equal(stored(noGain).effect.firstTryBaseline, 0.8);
assert.equal(stored(noGain).effect.baselineTasks, 5, 'only tasks before decidedAt count');
assert.equal(stored(noGain).effect.recalculated, true);
assert.equal(stored(noGain).effect.deliveries, 20, 'deliveries stay as stored');
assert.equal(stored(noGain).effect.firstTryWith, 0.5, 'firstTryWith stays as stored');
assert.equal(stored(noGain).effect.decidedAt, FEB, 'decidedAt stays as stored');
assert.equal(stored(stale).status, 'expired', 'a stale legacy lesson still expires');
assert.match(stored(stale).decisionNote, /stale/);
assert.equal(stored(fresh).status, 'expired', 'a lesson approved after the fix with no gain still expires');
assert.match(stored(fresh).decisionNote, /no-gain/);

const candidates = retireCandidates(loadLearnings(root).learnings);
assert.deepEqual(
  candidates.map((c) => [c.id, c.reason]),
  [[noGain, 'no-gain']],
  'the legacy lesson with no gain is a retire candidate',
);

// A second run changes nothing and writes nothing.
const bytes = fs.readFileSync(file);
assert.equal(expireLessons(root, Date.now()), 0);
assert.equal(recalculateBaselines(root, () => {
  throw new Error('a recalculated lesson was measured again');
}), 0);
assert.ok(fs.readFileSync(file).equals(bytes), 'the file bytes are the same');

// Too little history: the baseline is unknown and the lesson is no retire candidate.
const sparse = makeProject(history.slice(0, 3));
const sparseId = proposeLearning(sparse, { insight: 'little history', role: 'backend' }).id;
decideLearning(sparse, sparseId, 'approved');
editEffect(sparse, sparseId, legacyEffect({ decidedAt: FEB, lastDeliveredAt: now }));
assert.equal(expireLessons(sparse, Date.now()), 0);
const sparseLesson = loadLearnings(sparse).learnings[0];
assert.equal(sparseLesson.status, 'approved');
assert.equal(sparseLesson.effect.firstTryBaseline, null, 'too few earlier tasks is an unknown baseline');
assert.equal(sparseLesson.effect.baselineTasks, 3);
assert.deepEqual(retireCandidates(loadLearnings(sparse).learnings), []);
console.log('lesson recalculate ok');
