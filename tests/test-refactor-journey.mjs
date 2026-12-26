// The issue #90 path in one project: module map, rules baseline, hotspot, refactor proposal, gate and shrink.
import { testHome } from './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildHotspotReport } from '../dist/app/hotspot-facts.js';
import { hotspotParts } from '../dist/app/hotspots.js';
import { readBaselineHistory } from '../dist/core/rules/baseline-history.js';
import { baselinePath, loadBaseline, saveBaseline } from '../dist/core/rules/rule-baseline.js';
import { shrinkBaseline } from '../dist/core/rules/engine.js';
import { loadModuleMap } from '../dist/core/rules/module-map.js';
import { runProjectRules } from '../dist/core/rules/run-rules.js';
import { buildRefactorDraft } from '../dist/core/refactor-draft.js';
import { decidePlanChange, isRefusal, loadPlanChanges, proposePlanChange } from '../dist/core/plan-changes.js';
import { checkRefactor } from '../dist/core/verifier/refactor-check.js';
import { CircuitBreaker } from '../dist/governor/circuit-breaker.js';
import { appendEvent } from '../dist/modules/insights/index.js';
import { resolveState, statePath } from '../dist/modules/state/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtureFiles = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'shop-refactor', 'files.json'), 'utf8'));
const ORDER = 'src/services/order.ts';
const MODEL = 'src/models/order.ts';
const CART = 'src/routes/cart.ts';
const VERIFY = 'node check-order.mjs';
const REFACTOR_TASK = 'task-2';
const TIMEOUT_MS = 60_000;
const DAY_MS = 86_400_000;
const PASSING_GATE = { success: true, exitCode: 0, stdout: '', stderr: '', durationMs: 0 };
const RULES = [
  {
    id: 'PROJECT-ARCH-001', check: 'imports', mode: 'block', files: ['src/'], except: ['src/models/'],
    forbid: ['pg'], reason: 'Only models may import pg.', fix: 'Move the pg code into src/models/.',
  },
  {
    id: 'PROJECT-MOD-001', check: 'modules', mode: 'block', files: ['src/'],
    reason: 'Modules import only what the map allows.', fix: 'Import through the module the map allows.',
  },
];
const MODULE_MAP = {
  version: 1,
  layout: 'modular-monolith',
  modules: {
    routes: { owns: ['src/routes/**'], mayImport: ['services'], entry: [CART] },
    services: { owns: ['src/services/**'], mayImport: ['models'], entry: [ORDER], exports: ['total', 'placeOrder'] },
    models: { owns: ['src/models/**'], mayImport: [], entry: [MODEL], exports: ['saveOrder'] },
  },
};

const root = fs.realpathSync(fs.mkdtempSync(path.join(testHome, 'refactor-journey-')));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const absolute = (rel) => path.join(root, rel);
const readText = (rel) => fs.readFileSync(absolute(rel), 'utf8');
const writeFiles = (files) => {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(absolute(rel)), { recursive: true });
    fs.writeFileSync(absolute(rel), text);
  }
};
const planFile = absolute(path.join('.ai', 'master_plan.json'));
const planTasks = () => JSON.parse(fs.readFileSync(planFile, 'utf8')).milestones[0].tasks;
const snapshot = () => ({
  plan: fs.readFileSync(planFile, 'utf8'),
  map: fs.readFileSync(mapFile, 'utf8'),
  baseline: fs.readFileSync(baselinePath(root), 'utf8'),
});
const ok = (value) => assert.ok(value, `expected a truthy result, got ${value}`);

console.log('--- Project from the fixture ---');
git('init', '-q');
git('config', 'user.email', 't@example.com');
git('config', 'user.name', 'T');
git('config', 'commit.gpgsign', 'false');
writeFiles(fixtureFiles);
git('add', '-A');
git('commit', '-qm', 'start');
const startRef = git('rev-parse', 'HEAD');
const startOrder = readText(ORDER);
const startModel = readText(MODEL);

fs.mkdirSync(absolute('.ai/state'), { recursive: true });
fs.mkdirSync(absolute('.nativ'));
fs.writeFileSync(absolute('.nativ/config.json'), JSON.stringify({ rules: RULES }));
fs.writeFileSync(absolute('.ai/master_plan.json'), JSON.stringify({
  version: '1.0.0', projectName: 'shop-refactor', lastUpdated: '2026-12-01T00:00:00.000Z',
  overallStatus: 'in_progress', activeMilestoneId: 'm1',
  milestones: [{
    id: 'm1', name: 'Shop', status: 'in_progress',
    tasks: [{
      id: 'task-1', title: 'Shop routes', description: '', assignedSubagent: 'backend', dependencies: [],
      targetFiles: [CART], status: 'completed', verificationCommand: VERIFY, notes: '',
    }],
  }],
}));
// The state folder is resolved once the project has its .ai and .nativ folders.
const mapFile = statePath(resolveState(root), 'moduleMap');
fs.mkdirSync(path.dirname(mapFile), { recursive: true });
fs.writeFileSync(mapFile, JSON.stringify(MODULE_MAP));

console.log('--- Step 1: the module map loads ---');
assert.deepEqual(Object.keys(loadModuleMap(root).modules), ['routes', 'services', 'models']);

console.log('--- Step 2: the rules report nothing new once the baseline holds them ---');
const found = runProjectRules(root);
assert.equal(found.open.length, 4, 'three pg imports and one route into models');
const accepted = found.open.map((hit) => ({
  rule: hit.rule.id, file: hit.file, what: hit.what, text: hit.text,
  at: new Date(Date.now() - DAY_MS).toISOString(), by: 'Owner',
}));
fs.mkdirSync(path.dirname(baselinePath(root)), { recursive: true });
saveBaseline(root, () => accepted);
const settled = runProjectRules(root);
assert.deepEqual(settled.open, []);
assert.equal(loadBaseline(root).length, 4);
const modulesRule = settled.rules.find((rule) => rule.id === 'PROJECT-MOD-001');
assert.deepEqual([modulesRule.open, modulesRule.accepted], [0, 1]);
const settledState = snapshot();

console.log('--- Step 3: the hotspot report ---');
const now = new Date();
const at = now.toISOString();
const changed = (n) => ({
  v: 1, at, src: 'cli', lane: { id: 'pm' }, kind: 'task', task: { id: `task-${n}`, via: 'command' },
  data: { action: 'complete', changes: { scope: 'main', base: null, files: [ORDER] } },
});
for (let n = 91; n <= 102; n += 1) ok(appendEvent(root, changed(n)));
ok(appendEvent(root, {
  v: 1, at, src: 'cli', lane: { id: 'verifier' }, kind: 'finding', task: { id: 'task-102', via: 'command' },
  data: { id: 'f1', kind: 'defect', severity: 'high', path: ORDER },
}));
const built = buildHotspotReport(root, { now });
assert.ok('report' in built, built.error);
const [hot] = built.report.hotspots;
assert.equal(hot.path, ORDER);
assert.equal(built.report.hotspots.length, 1, 'the route file has one part, so it is no hotspot');
assert.equal(hot.module, 'services');
assert.equal(hot.taskChanges, 12);
assert.deepEqual(hot.findings, { high: 1, medium: 0, low: 0 });
assert.deepEqual(hot.baselined, { 'PROJECT-ARCH-001': 3 });
const parts = hotspotParts(hot);
assert.ok(parts.changes > 0 && parts.findings > 0 && parts.baselined > 0, JSON.stringify(parts));
assert.equal(parts.size, 0, 'order.ts is under the line limit');
assert.deepEqual(snapshot(), settledState, 'events change no plan, map or baseline');

console.log('--- Step 4: the proposal is filed and changes nothing ---');
const draft = buildRefactorDraft(root, { file: ORDER, facts: hot, files: [MODEL], verify: VERIFY });
assert.ok(!('error' in draft), draft.error);
const proposed = proposePlanChange(root, { taskId: '', addTask: draft.draft, reason: draft.reason });
assert.ok(!isRefusal(proposed), proposed.message);
assert.equal(proposed.status, 'proposed');
assert.ok(loadPlanChanges(root).changes.some((c) => c.id === proposed.id && c.status === 'proposed'));
assert.equal(planTasks().length, 1);
assert.deepEqual(snapshot(), settledState, 'a proposal changes no plan, map or baseline');

console.log('--- Step 5: the owner approves and the task joins the plan ---');
const decided = decidePlanChange(root, proposed.id, 'approved', {
  decider: { kind: 'person', name: 'Ann', via: 'cli' },
});
assert.ok(!isRefusal(decided), decided.message);
assert.equal(decided.status, 'approved');
assert.equal(decided.effects.addedTaskId, REFACTOR_TASK);
const refactorTask = planTasks().find((t) => t.id === REFACTOR_TASK);
assert.equal(refactorTask.status, 'pending');
assert.deepEqual(refactorTask.refactor, { file: ORDER, module: 'services', changeId: decided.id });
assert.deepEqual(refactorTask.targetFiles, [ORDER, MODEL]);
assert.equal(snapshot().map, settledState.map, 'the decision leaves the map alone');
assert.equal(snapshot().baseline, settledState.baseline, 'the decision leaves the baseline alone');
const approvedState = snapshot();

console.log('--- Step 6: a refactor that breaks a test is refused ---');
CircuitBreaker.recordBaseline(root, REFACTOR_TASK, startRef);
const claimed = { ...refactorTask, status: 'in_progress', claimedAt: new Date().toISOString() };
writeFiles({ [ORDER]: startOrder.replace('export function total(', 'export function sum(')
  .replace('return total(items)', 'return sum(items)') });
const broke = await checkRefactor(root, root, claimed, TIMEOUT_MS, PASSING_GATE);
const behaviour = broke.findings.filter((f) => f.rule === 'NATIV-REFACTOR-001');
assert.equal(behaviour.length, 1);
assert.match(behaviour[0].message, /test "totals an order" passed before and is failing now/);
assert.ok(broke.findings.some((f) => f.rule === 'NATIV-REFACTOR-002'), 'the removed export is a finding too');

console.log('--- Step 7: the right refactor completes ---');
const pgLines = startOrder.split('\n').filter((line) => line.includes("from 'pg'"));
const rightOrder = startOrder.split('\n').filter((line) => !pgLines.includes(line)).join('\n').replace(/^\n+/, '');
writeFiles({ [ORDER]: rightOrder, [MODEL]: `${pgLines.join('\n')}\n\n${startModel}` });
const done = await checkRefactor(root, root, claimed, TIMEOUT_MS, PASSING_GATE);
assert.deepEqual(done.findings, []);
assert.deepEqual(snapshot(), approvedState, 'a gate check writes no plan, map or baseline');

console.log('--- Step 8: the baseline shrinks, and only that changes it ---');
const dropped = await shrinkBaseline(root, [ORDER, MODEL], REFACTOR_TASK);
assert.equal(dropped.length, 3);
assert.equal(loadBaseline(root).length, 1, 'the route entry stays');
const last = readBaselineHistory(root).at(-1);
assert.equal(last.reason, 'shrink');
assert.equal(last.taskId, REFACTOR_TASK);
assert.equal(snapshot().map, settledState.map, 'the shrink leaves the map alone');

fs.rmSync(root, { recursive: true, force: true });
console.log('refactor journey ok');
