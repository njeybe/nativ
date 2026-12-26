import assert from 'node:assert/strict';
import { lessonBaseline, MIN_BASELINE_TASKS } from '../src/modules/insights/index.ts';

const t = (role, files, finishedAt, firstTry) => ({ role, files, finishedAt, firstTry });
const BEFORE = '2026-02-01T00:00:00Z';
const q = { role: 'backend', files: ['src/core/z.ts'], before: BEFORE };

// Six earlier backend tasks in src/core that count, three of them first-try passes.
const core = [
  t('backend', ['src/core/a.ts'], '2026-01-01T00:00:00Z', true),
  t('backend', ['src/core/b.ts'], '2026-01-02T00:00:00Z', false),
  t('backend', ['src/core/c.ts'], '2026-01-03T00:00:00Z', null),
  t('backend', ['src/core/d.ts'], '2026-03-01T00:00:00Z', false),
  t('backend', ['src/cli/x.ts'], '2026-01-01T00:00:00Z', false),
  t('frontend', ['src/core/e.ts'], '2026-01-01T00:00:00Z', false),
  t('backend', ['src/core/f.ts'], '2026-01-04T00:00:00Z', true),
  t('backend', ['src/core/g.ts'], '2026-01-05T00:00:00Z', false),
  t('backend', ['src/core/h.ts'], '2026-01-06T00:00:00Z', true),
  t('backend', ['src/core/i.ts'], '2026-01-07T00:00:00Z', false),
];
const failing = [1, 2, 3, 4, 5].map((n) => t('backend', [`src/core/k${n}.ts`], '2026-01-10T00:00:00Z', false));
const tests = [1, 2, 3, 4, 5].map((n) => t('backend', [`tests/t${n}.mjs`], '2026-01-10T00:00:00Z', true));

assert.ok(MIN_BASELINE_TASKS === 5);
assert.deepEqual(lessonBaseline(core, q), { rate: 0.5, tasks: 6 });
assert.deepEqual(lessonBaseline(core, { ...q, role: 'qa' }), { rate: null, tasks: 0 });
assert.deepEqual(lessonBaseline([], q), { rate: null, tasks: 0 }, 'no earlier tasks is unknown');
assert.deepEqual(lessonBaseline(core.slice(0, 3), q), { rate: null, tasks: 2 }, 'under 5 tasks is unknown');
assert.deepEqual(lessonBaseline(failing, { ...q, files: ['src/core/'] }), { rate: 0, tasks: 5 }, 'a real 0% is 0');
assert.deepEqual(lessonBaseline(core, { files: q.files, before: BEFORE }), { rate: 3 / 7, tasks: 7 }, 'no role');
assert.deepEqual(lessonBaseline(core, { role: 'backend', files: [], before: BEFORE }), {
  rate: 3 / 7, tasks: 7,
}, 'no files matches every task');
assert.deepEqual(lessonBaseline(tests, { role: 'backend', files: ['tests/'], before: BEFORE }), {
  rate: 1, tasks: 5,
}, 'a directory pattern');
assert.deepEqual(lessonBaseline(tests, { role: 'backend', files: ['tests/*.mjs'], before: BEFORE }), {
  rate: 1, tasks: 5,
}, 'a glob pattern');
console.log('lesson baseline ok');
