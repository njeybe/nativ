import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { draftLessons } from '../src/core/lessons/draft.ts';
import { loadLearnings } from '../src/core/learnings.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'draft-'));
fs.mkdirSync(path.join(root, '.ai'), { recursive: true });
const cand = (id, confidence, kind, task) => ({
  id, fingerprint: id, kind, area: 'src/', role: 'backend', codes: [], confidence,
  evidence: [{ taskId: task, eventId: 'e-' + task }], firstAt: '', lastAt: '', status: 'open',
});
const store = { rejected: {}, candidates: [
  cand('a', 0.8, 'violation', 'n'), cand('b', 0.2, 'violation', 'n'),
  cand('c', 0.8, 'finding', 'c'), cand('d', 0.8, 'finding', 'g'),
] };
const files = { c: ['.ai/db_schema.json'], g: ['AGENTS.md'], n: ['src/x.ts'] };
let calls = 0;
const complete = async () => { calls++; return 'x'.repeat(400); };
const out = await draftLessons(store, { root, complete, filesOf: (t) => files[t] ?? [] });
assert.equal(calls, 1);
assert.equal(out.candidates[0].status, 'drafted');
assert.ok(out.candidates[0].learningId);
assert.deepEqual(out.candidates.slice(1).map((c) => c.status), ['open', 'open', 'open']);
const l = loadLearnings(root).learnings[0];
assert.equal(l.insight.length, 300);
assert.equal(l.source, 'suggested');
assert.equal(l.candidateId, 'a');
assert.deepEqual(l.evidence, [{ taskId: 'n', eventId: 'e-n' }]);

// A candidate that already has a proposed lesson is not drafted again.
calls = 0;
const again = { rejected: {}, candidates: [cand('a', 0.8, 'violation', 'n')] };
const out2 = await draftLessons(again, { root, complete, filesOf: (t) => files[t] ?? [] });
assert.equal(calls, 0);
assert.equal(out2.candidates[0].status, 'drafted');
assert.equal(out2.candidates[0].learningId, l.id);
assert.equal(loadLearnings(root).learnings.length, 1);
console.log('ok');
