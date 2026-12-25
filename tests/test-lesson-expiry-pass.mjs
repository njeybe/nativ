import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { proposeLearning, decideLearning, loadLearnings, learningsPath } from '../src/modules/learning/index.ts';
import { expireLessons } from '../src/app/lesson-mining.ts';

const DAY = 86400000;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'expiry-pass-'));
const approve = (text) => {
  const l = proposeLearning(root, { insight: text });
  decideLearning(root, l.id, 'approved');
  return l.id;
};
const stale = approve('stale one');
const noGain = approve('no gain one');
const fine = approve('fine one');
const legacy = approve('legacy one');
const unknown = approve('unknown one');
const file = learningsPath(root);
const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
const by = (id) => doc.learnings.find((x) => x.id === id);
by(stale).effect.decidedAt = new Date(Date.now() - 61 * DAY).toISOString();
by(noGain).effect.deliveries = 10;
by(noGain).effect.firstTryWith = 0.3;
by(noGain).effect.firstTryBaseline = 0.5;
by(noGain).effect.baselineTasks = 10;
by(noGain).effect.lastDeliveredAt = new Date().toISOString();
for (const id of [legacy, unknown]) {
  by(id).effect.deliveries = 10;
  by(id).effect.firstTryWith = 0.3;
  by(id).effect.lastDeliveredAt = new Date().toISOString();
}
by(legacy).effect.firstTryBaseline = 0.5;
delete by(legacy).effect.baselineTasks;
by(unknown).effect.firstTryBaseline = null;
fs.writeFileSync(file, JSON.stringify(doc));

assert.equal(expireLessons(root, Date.now()), 2);
const status = (id) => loadLearnings(root).learnings.find((x) => x.id === id);
assert.equal(status(stale).status, 'expired');
assert.match(status(stale).decisionNote, /stale/);
assert.equal(status(noGain).status, 'expired');
assert.match(status(noGain).decisionNote, /no-gain/);
assert.equal(status(fine).status, 'approved');
assert.equal(status(legacy).status, 'approved', 'a lesson stored before the baseline was recorded stays');
assert.equal(status(unknown).status, 'approved', 'an unknown baseline never expires for no gain');
assert.equal(expireLessons(root, Date.now()), 0);
console.log('ok');
