// Hotspot score: the formula, the thresholds, the order, the module grouping and the period facts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { scoreHotspots, HOTSPOT_LINE_LIMIT } from '../src/app/hotspots.ts';
import { buildHotspotReport, countablePath, periodStart } from '../src/app/hotspot-facts.ts';
import { renderHotspots } from '../src/commands/scorecard-render.ts';
import { runReview } from '../src/commands/review.ts';
import { appendEvent } from '../src/modules/insights/index.ts';
import { resolveState, statePath } from '../src/modules/state/index.ts';

const facts = (path, over = {}) => ({
  path,
  module: 'services',
  taskChanges: 0,
  findings: { high: 0, medium: 0, low: 0 },
  baselined: {},
  lines: 100,
  ...over,
});

console.log('--- hotspot score ---');

// 14 changes saturate; 3 high + 2 medium + 3 low = 10 of 12; 3 baselined of 5; 180 lines over the limit.
const order = facts('src/services/order.ts', {
  taskChanges: 14,
  findings: { high: 1, medium: 2, low: 3 },
  baselined: { 'NATIV-ARCH-001': 3 },
  lines: 480,
});
const [top] = scoreHotspots([order]);
assert.equal(top.score, 0.81);
assert.equal(top.hotspot, true);

const same = [order, facts('src/a.ts', { taskChanges: 4 })];
assert.deepEqual(scoreHotspots(same), scoreHotspots([...same].reverse()), 'same facts, same result');

const oneOfTwo = facts('src/only-changes.ts', { taskChanges: 12 });
assert.equal(scoreHotspots([oneOfTwo])[0].hotspot, false, 'one part alone is not a hotspot');

const twoParts = facts('src/two.ts', { taskChanges: 12, baselined: { R: 5 } });
assert.equal(scoreHotspots([twoParts])[0].score, 0.55);
assert.equal(scoreHotspots([twoParts])[0].hotspot, true);

const low = facts('src/low.ts', { taskChanges: 6, baselined: { R: 1 } });
assert.equal(scoreHotspots([low])[0].score, 0.22);
assert.equal(scoreHotspots([low])[0].hotspot, false, 'below 0.40 is not a hotspot');

const tied = [facts('src/b.ts', { taskChanges: 12, baselined: { R: 5 } }),
  facts('src/a.ts', { taskChanges: 12, baselined: { R: 5 } })];
assert.deepEqual(scoreHotspots(tied).map((f) => f.path), ['src/a.ts', 'src/b.ts'], 'ties sort by path');

const sized = facts('src/big.ts', { taskChanges: 12, lines: HOTSPOT_LINE_LIMIT * 2 });
assert.equal(scoreHotspots([sized])[0].score, 0.5);

const weighted = scoreHotspots([twoParts], { changes: 0.7 })[0];
assert.equal(weighted.score, 0.9, 'weights override the defaults');

console.log('--- period ---');
const now = new Date('2026-12-26T12:00:00.000Z');
assert.equal(periodStart(now).toISOString(), '2026-11-26T12:00:00.000Z', 'default is 30 days before now');
assert.equal(periodStart(now, '2026-12-01').toISOString(), '2026-12-01T00:00:00.000Z');
assert.equal(periodStart(now, '2026-02-31'), null, 'an impossible day is refused');
assert.equal(periodStart(now, 'yesterday'), null);

console.log('--- countable paths ---');
for (const file of ['CHANGELOG.md', 'docs/reference.md', 'data/surface.json', 'config/app.yaml',
  'src/__snapshots__/a.snap', 'yarn.lock', 'src/types.d.ts', 'src/app/x.test.ts', 'tests/a.ts',
  'src/generated/api.ts', 'src/app/x.min.js']) {
  assert.equal(countablePath(file), false, `${file} is not a hotspot`);
}
assert.equal(countablePath('src/app/hotspot-facts.ts'), true);
assert.equal(countablePath('src/web/theme.css'), true, 'style sheets stay in');

console.log('--- rendering ---');
const report = {
  since: '2026-11-26',
  hotspots: scoreHotspots([order, facts('src/web/page.ts', { module: 'web', taskChanges: 12,
    baselined: { R: 5 } })]).filter((f) => f.hotspot),
};
const text = renderHotspots(report);
assert.ok(text.includes('HOTSPOT  services  src/services/order.ts   score 0.81'), text);
assert.ok(text.includes('14 task changes · 6 findings · 3 baselined NATIV-ARCH-001 · 480 lines (limit 300)'));
assert.ok(text.includes('Suggested: nativ plan propose --refactor src/services/order.ts'));
assert.ok(text.indexOf('services') < text.indexOf('web'), 'the best module comes first');
assert.equal(renderHotspots({ since: '2026-11-26', hotspots: [] }), 'No hotspots since 2026-11-26.');
assert.ok(!renderHotspots(report, 1).includes('src/web/page.ts'), 'the limit keeps the top rows only');

console.log('--- facts from a project ---');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-hotspots-'));
const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
fs.mkdirSync(path.join(root, '.ai', 'settings'), { recursive: true });
fs.mkdirSync(path.join(root, '.ai', 'state'), { recursive: true });
git(['init', '-q']);
git(['config', 'user.email', 'test@example.invalid']);
git(['config', 'user.name', 'test']);
fs.mkdirSync(path.join(root, 'src'), { recursive: true });
fs.writeFileSync(path.join(root, 'src', 'hot.ts'), 'const a = 1;\n'.repeat(320));
fs.writeFileSync(path.join(root, 'src', 'calm.ts'), 'export {};\n');
git(['add', '.']);
git(['commit', '-q', '-m', 'work on task-700']);
const at = now.toISOString();
const complete = (taskId, changes) => ({
  v: 1, at, src: 'cli', lane: { id: 'pm' }, kind: 'task', task: { id: taskId, via: 'command' },
  data: { action: 'complete', ...(changes ? { changes } : {}) },
});
assert.ok(appendEvent(root, complete('task-1', { scope: 'main', base: null, files: ['src/hot.ts'] })));
assert.ok(appendEvent(root, complete('task-2', { scope: 'main', base: null, files: ['src/hot.ts'] })));
for (let n = 3; n <= 11; n += 1) {
  assert.ok(appendEvent(root, complete(`task-${n}`, { scope: 'main', base: null, files: ['src/hot.ts'] })));
}
assert.ok(appendEvent(root, complete('task-700', undefined)));
const finding = (id, severity, pathName) => ({
  v: 1, at, src: 'cli', lane: { id: 'verifier' }, kind: 'finding', task: { id: 'task-1', via: 'command' },
  data: { id, kind: 'defect', severity, path: pathName },
});
assert.ok(appendEvent(root, finding('f1', 'high', 'src/hot.ts')));
assert.ok(appendEvent(root, finding('f2', 'low', 'src/hot.ts')));
assert.ok(appendEvent(root, finding('f3', 'medium', 'src/hot.ts')));
assert.ok(appendEvent(root, {
  v: 1, at, src: 'cli', lane: { id: 'pm' }, kind: 'finding-answer', task: { id: 'task-1', via: 'command' },
  data: { id: 'f3', kind: 'defect', severity: 'medium', outcome: 'declined', reasonKind: 'mistaken' },
}));
const baselineFile = statePath(resolveState(root), 'rulesBaseline');
fs.mkdirSync(path.dirname(baselineFile), { recursive: true });
fs.writeFileSync(baselineFile, JSON.stringify({
  version: 1,
  entries: [
    { rule: 'NATIV-ARCH-001', file: 'src/hot.ts', what: 'x', text: 'x', at },
    { rule: 'NATIV-ARCH-001', file: 'src/hot.ts', what: 'y', text: 'y', at },
  ],
}));

const built = buildHotspotReport(root, { now });
assert.ok('report' in built, built.error);
assert.equal(built.report.since, '2026-11-26');
const [hot] = built.report.hotspots;
assert.equal(hot.path, 'src/hot.ts');
// Eleven complete events name the file, and the task with no changes fact is found in git history.
assert.equal(hot.taskChanges, 12);
assert.deepEqual(hot.findings, { high: 1, medium: 0, low: 1 }, 'declined findings are left out');
assert.equal(hot.baselined['NATIV-ARCH-001'], 2);
assert.equal(hot.lines, 320);
assert.equal(hot.module, null, 'no module map means no module');
assert.equal(built.report.hotspots.some((f) => f.path === 'src/calm.ts'), false);

const bad = buildHotspotReport(root, { now, since: '2026-13-01' });
assert.ok('error' in bad);

console.log('--- review output ---');
const printed = async (options) => {
  const lines = [];
  const origLog = console.log;
  const origError = console.error;
  console.log = (...a) => lines.push(a.join(' '));
  console.error = () => {};
  try { await runReview([], root, options); } finally {
    console.log = origLog;
    console.error = origError;
  }
  return lines.join('\n');
};
const quiet = await printed({});
assert.ok(quiet.includes('Nothing to review.'), quiet);
assert.ok(!quiet.includes('HOTSPOT'), 'nothing reviewed, no hotspots');
const asJson = await printed({ json: true });
assert.ok(JSON.parse(asJson).length === 0 && !asJson.includes('HOTSPOT'), 'json stays plain');

fs.rmSync(root, { recursive: true, force: true });
console.log('hotspots ok');
