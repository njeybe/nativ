import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  proposeLearning, decideLearning, learningsPath, learningsForTask, retireCandidates, LEARNING_STATUSES,
} from '../src/modules/learning/index.ts';
import { runLearnRetire } from '../src/commands/learn.ts';

assert.ok(LEARNING_STATUSES.includes('retired'));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'retire-'));
fs.mkdirSync(path.join(root, 'src'));
const approve = (insight, files) => {
  const l = proposeLearning(root, { insight, files });
  decideLearning(root, l.id, 'approved');
  return l.id;
};
const noGain = approve('no gain', ['src/']);
const young = approve('young', ['src/']);
const gone = approve('gone', ['old/']);
const good = approve('good', ['src/']);
// Their own folder keeps them out of the task's five-lesson window below.
fs.mkdirSync(path.join(root, 'lib'));
const unknown = approve('unknown baseline', ['lib/']);
const recalc = approve('recalculated', ['lib/']);
const file = learningsPath(root);
const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
const by = (id) => doc.learnings.find((x) => x.id === id);
Object.assign(by(noGain).effect, { deliveries: 8, firstTryWith: 0.4, firstTryBaseline: 0.5 });
Object.assign(by(young).effect, { deliveries: 7, firstTryWith: 0.1, firstTryBaseline: 0.5 });
Object.assign(by(good).effect, { deliveries: 20, firstTryWith: 0.9, firstTryBaseline: 0.5 });
Object.assign(by(unknown).effect, { deliveries: 8, firstTryWith: 0.1, firstTryBaseline: null });
Object.assign(by(recalc).effect, {
  deliveries: 8, firstTryWith: 0.4, firstTryBaseline: 0.5, recalculated: true,
});
fs.writeFileSync(file, JSON.stringify(doc));

const stored = () => JSON.parse(fs.readFileSync(file, 'utf8')).learnings;
const exists = (p) => fs.existsSync(path.join(root, p));
const found = retireCandidates(stored(), 8, exists);
assert.deepEqual(found.map((c) => [c.id, c.reason]), [
  [noGain, 'no-gain'], [gone, 'files-gone'], [recalc, 'no-gain'],
]);
assert.ok(!found.some((c) => c.id === unknown), 'an unknown baseline is never a no-gain candidate');
assert.ok(found.every((c) => c.detail));

const task = { assignedSubagent: 'backend', targetFiles: ['src/a.ts', 'old/b.ts'] };
assert.ok(learningsForTask(root, task).some((l) => l.id === noGain));
const res = decideLearning(root, noGain, 'retired', 'no help');
assert.equal(res.status, 'retired');
assert.ok(!learningsForTask(root, task).some((l) => l.id === noGain));
const after = stored().find((x) => x.id === noGain);
assert.equal(after.status, 'retired');
assert.deepEqual(retireCandidates([after], 8, exists), []);

// Headless: no terminal in the test run, so the command refuses and changes nothing.
const errors = [];
const origError = console.error;
console.error = (m) => errors.push(String(m));
await runLearnRetire(good, root);
console.error = origError;
process.exitCode = 0;
assert.match(errors.join('\n'), /interactive terminal/);
assert.equal(stored().find((x) => x.id === good).status, 'approved');
console.log('ok');
