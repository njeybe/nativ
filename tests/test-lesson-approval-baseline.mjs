// Every approval path stores the baseline it was judged against; TypeScript refuses one without it.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { handleLearningDecide } from '../src/server/routes/decide-routes.ts';
import { runLearnDecide } from '../src/commands/learn.ts';
import { settle } from '../src/core/review/review-apply.ts';
import { bulkApprove } from '../src/core/review/bulk.ts';
import { proposeLearning, loadLearnings, lessonContent, decideLearning } from '../src/core/learnings.ts';
import { grantDelegation } from '../src/core/delegation.ts';
import { ROLLUP_VERSION, rollupPath } from '../src/modules/insights/index.ts';
import { resolveState, statePath } from '../src/modules/state/index.ts';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const JAN = '2026-01-10T00:00:00Z';

// Five earlier backend tasks in an archived milestone; three of them passed first try (60%).
const earlier = ['b1', 'b2', 'b3', 'b4', 'b5'].map((id, i) => ({
  id, assignedSubagent: 'backend', targetFiles: [`src/core/${id}.ts`], status: 'completed',
  firstTry: i < 3,
}));
const score = (task) => ({
  taskId: task.id,
  milestoneId: 'm1',
  doer: { role: 'nativ:worker', model: null, lane: null },
  attempts: [{ at: JAN, pass: task.firstTry }],
  firstTry: task.firstTry,
});
const archivedMilestone = {
  id: 'm1',
  name: 'm1',
  status: 'completed',
  tasks: [],
  archived: {
    summary: 's', commit: null, check: 'c', archivedAt: JAN, taskCount: earlier.length,
    taskIds: earlier.map((t) => t.id), file: '.ai/archive/m1.json',
  },
};

function makeProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lesson-approval-baseline-'));
  fs.mkdirSync(path.join(root, '.ai'));
  fs.mkdirSync(path.join(root, '.nativ'));
  const state = resolveState(root);
  const planFile = statePath(state, 'plan');
  const archiveDir = statePath(state, 'archiveDir');
  fs.mkdirSync(path.dirname(planFile), { recursive: true });
  fs.mkdirSync(archiveDir, { recursive: true });
  fs.writeFileSync(planFile, JSON.stringify({
    projectName: 'demo', activeMilestoneId: 'm2', milestones: [archivedMilestone],
  }));
  fs.writeFileSync(path.join(archiveDir, 'm1.json'), JSON.stringify({ id: 'm1', tasks: earlier }));
  fs.mkdirSync(path.dirname(rollupPath(root)), { recursive: true });
  const tasks = Object.fromEntries(earlier.map((t) => [t.id, score(t)]));
  fs.writeFileSync(rollupPath(root), JSON.stringify({ v: ROLLUP_VERSION, coveredThrough: null, tasks }));
  return root;
}

const root = makeProject();
const proposed = (role, insight) => proposeLearning(root, { insight, role }).id;
const stored = (id) => loadLearnings(root).learnings.find((l) => l.id === id);
const assertBaseline = (id, rate, tasks) => {
  const effect = stored(id).effect;
  assert.equal(stored(id).status, 'approved', `${id} is approved`);
  assert.strictEqual(effect.firstTryBaseline, rate, `${id} firstTryBaseline`);
  assert.equal(effect.baselineTasks, tasks, `${id} baselineTasks`);
};

// Studio: the decide route.
const studio = proposed('backend', 'approved in the studio');
handleLearningDecide(root, { id: studio, decision: 'approve', seen: lessonContent(stored(studio)) });
assertBaseline(studio, 0.6, 5);

// Studio reject: no history is stored.
const studioNo = proposed('backend', 'rejected in the studio');
handleLearningDecide(root, { id: studioNo, decision: 'reject', seen: lessonContent(stored(studioNo)) });
assert.equal(stored(studioNo).status, 'rejected');
assert.equal(stored(studioNo).effect, undefined, 'a rejection stores no effect');

// Terminal: runLearnDecide under a lesson delegation, so no terminal is needed.
grantDelegation(root, { by: 'owner', scope: ['lesson'] });
const terminal = proposed('backend', 'approved in the terminal');
const savedRole = process.env.NATIV_ROLE;
try {
  process.env.NATIV_ROLE = 'pm';
  await runLearnDecide(terminal, 'approved', root, { yes: true });
} finally {
  if (savedRole === undefined) {
    delete process.env.NATIV_ROLE;
  } else {
    process.env.NATIV_ROLE = savedRole;
  }
}
assert.equal(process.exitCode, undefined, 'the terminal approval did not fail');
assertBaseline(terminal, 0.6, 5);

// Agent review: settle, with the reviewer's decider.
const reviewed = proposed('backend', 'approved by the agent review');
const reviewDeps = { log: () => {}, complete: async () => { throw new Error('unused'); } };
const reviewer = { kind: 'person', via: 'cli', name: 'Ann' };
const settleLesson = (id) => {
  const record = stored(id);
  const ctx = { root, plan: { milestones: [] }, deps: reviewDeps, out: [] };
  return settle(ctx, { kind: 'lesson', record }, true, reviewer, lessonContent(record));
};
assert.equal(settleLesson(reviewed).result, 'approved');
assertBaseline(reviewed, 0.6, 5);

// No history for the role: the baseline is null, not 0.
const noHistory = proposed('frontend', 'approved with no earlier frontend tasks');
assert.equal(settleLesson(noHistory).result, 'approved');
assertBaseline(noHistory, null, 0);

// Bulk review: two lessons in one batch; the history is read once for the whole batch.
const bulkA = proposed('backend', 'bulk approved one');
const bulkB = proposed('backend', 'bulk approved two');
const planFile = statePath(resolveState(root), 'plan');
const realRead = fs.readFileSync;
let planReads = 0;
fs.readFileSync = (file, ...rest) => {
  if (file === planFile) planReads += 1;
  return realRead(file, ...rest);
};
let approval;
try {
  approval = bulkApprove(root, [bulkA, bulkB], { by: 'Owner' });
} finally {
  fs.readFileSync = realRead;
}
assert.equal(approval.batch.items.length, 2, JSON.stringify(approval.skipped));
assertBaseline(bulkA, 0.6, 5);
assertBaseline(bulkB, 0.6, 5);
assert.equal(planReads, 1, `the history is read once per batch, read ${planReads} times`);

// Compile check: approving without a baseline is a type error, rejecting is not.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lesson-approval-types-'));
const useFile = path.join(tmp, 'use-learnings.ts');
const learningsModule = path.join(repo, 'src', 'core', 'learnings').replace(/\\/g, '/');
fs.writeFileSync(useFile, [
  `import { decideLearning } from ${JSON.stringify(learningsModule)};`,
  'declare const root: string;',
  "decideLearning(root, 'learn-01', 'approved');",
  "decideLearning(root, 'learn-01', 'rejected');",
  '',
].join('\n'));
const program = ts.createProgram([useFile], {
  strict: true,
  noEmit: true,
  module: ts.ModuleKind.CommonJS,
  moduleResolution: ts.ModuleResolutionKind.Node10,
  target: ts.ScriptTarget.ES2022,
  types: [],
  skipLibCheck: true,
});
const source = program.getSourceFile(useFile);
const errorLines = ts.getPreEmitDiagnostics(program, source)
  .filter((d) => d.file === source && d.category === ts.DiagnosticCategory.Error)
  .map((d) => source.getLineAndCharacterOfPosition(d.start).line + 1);
assert.deepEqual(errorLines, [3], 'only the approval without a baseline is a type error');

// The untyped call path still works for plain JavaScript callers.
assert.equal(typeof decideLearning(root, 'learn-99', 'rejected'), 'string');
console.log('lesson approval baseline ok');
