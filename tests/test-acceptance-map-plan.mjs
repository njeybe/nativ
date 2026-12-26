// The plan commands write the acceptance map; a proposal that loosens it is held for the owner.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addTask, readAcceptanceMapArg } from '../dist/app/index.js';
import {
  decidePlanChange, editPlanDirect, isRefusal, loadPlanChanges, proposePlanChange,
} from '../dist/core/plan-changes.js';
import { runReviews } from '../dist/core/review/review-run.js';
import { EXPLAIN_SYSTEM, SYSTEM_PROMPTS } from '../dist/core/review/rubric.js';
import { bulkApprove, lowRiskItems } from '../dist/core/review/bulk.js';
import { listDigest } from '../dist/core/review-digest.js';
import { undoDigestEntry } from '../dist/core/review/undo.js';
import { runPlanList } from '../dist/commands/plan.js';

delete process.env.NATIV_ROLE;
delete process.env.NATIV_RUN_ID;
delete process.env.NATIV_AGENT_ID;

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-map-plan-'));
const ai = (name) => path.join(root, '.ai', name);
fs.mkdirSync(path.join(root, '.ai'));
const readPlan = () => JSON.parse(fs.readFileSync(ai('master_plan.json'), 'utf8'));
const taskOf = (id) => readPlan().milestones[0].tasks.find((t) => t.id === id);
const task = (id, extra = {}) => ({
  id, title: id, description: '', assignedSubagent: 'backend', dependencies: [], targetFiles: ['a.ts'],
  status: 'pending', verificationCommand: 'true', ...extra,
});
const criteria = [
  'AC-01: Accepts valid credentials',
  'AC-02: Locks the account after five failed attempts',
  'AC-03: The error message is clear',
];
const baseMap = () => ({
  checks: {
    login: {
      run: 'node --test tests/login.test.mjs',
      kind: 'integration',
      report: { format: 'junit', path: 'reports/login.xml' },
      files: ['tests/login.test.mjs'],
    },
  },
  criteria: {
    'AC-01': { evidence: [{ check: 'login', tests: ['accepts valid', 'rejects bad'] }] },
    'AC-02': { evidence: [{ check: 'login', tests: ['locks'] }], hint: 'Add a lock test.' },
  },
});
const withMap = (id, extra = {}) => task(id, { acceptanceCriteria: criteria, acceptanceMap: baseMap(), ...extra });
const writePlan = (tasks) => fs.writeFileSync(ai('master_plan.json'), JSON.stringify({
  version: '1.0.0', projectName: 'd', lastUpdated: 'x', overallStatus: 'in_progress', activeMilestoneId: 'm1',
  milestones: [{ id: 'm1', name: 'M', status: 'in_progress', tasks }],
}));
const noCheck = () => null;
const approveAll = { calls: 0 };
const reviewerPrompts = new Set(Object.values(SYSTEM_PROMPTS));
const complete = async (_role, _root, req) => {
  if (!reviewerPrompts.has(req.system)) {
    assert.equal(req.system, EXPLAIN_SYSTEM, 'only the explanation prompt is not a reviewer prompt');
    // An empty explanation must change nothing about the hold.
    return { provider: 'fake', model: 'sonnet', text: '' };
  }
  approveAll.calls += 1;
  return {
    provider: 'fake', model: 'sonnet', text: JSON.stringify({ verdict: 'approve', reason: 'fits', note: 'ok' }),
  };
};

try {
  // The reader: JSON text, a file, and errors that name the file.
  const text = JSON.stringify(baseMap());
  assert.deepEqual(readAcceptanceMapArg(text).map, baseMap());
  const mapFile = path.join(root, 'map.json');
  fs.writeFileSync(mapFile, text);
  assert.deepEqual(readAcceptanceMapArg(mapFile).map, baseMap());
  assert.match(readAcceptanceMapArg(path.join(root, 'missing.json')).error, /missing\.json/);
  fs.writeFileSync(path.join(root, 'bad.json'), '{not json');
  assert.match(readAcceptanceMapArg(path.join(root, 'bad.json')).error, /bad\.json/);
  assert.match(readAcceptanceMapArg('{"checks"').error, /not valid JSON/);

  // task add: JSON text, a file, and the MCP object.
  writePlan([]);
  const addOptions = (extra) => ({ verify: 'true', files: 'a.ts', accept: criteria, ...extra });
  const fromText = await addTask(
    { title: 'Text', root, options: addOptions({ acceptanceMap: text }) }, { planCheck: noCheck },
  );
  assert.equal(fromText.ok, true, JSON.stringify(fromText));
  assert.deepEqual(fromText.result.task.acceptanceMap, baseMap());
  const fromFile = await addTask(
    { title: 'File', root, options: addOptions({ acceptanceMap: mapFile }) }, { planCheck: noCheck },
  );
  assert.deepEqual(fromFile.result.task.acceptanceMap, baseMap());
  const fromObject = await addTask(
    { title: 'Object', root, options: addOptions({ acceptanceMap: baseMap() }) }, { planCheck: noCheck },
  );
  assert.deepEqual(taskOf(fromObject.result.task.id).acceptanceMap, baseMap());

  // An invalid map reports every problem and writes nothing.
  const before = fs.readFileSync(ai('master_plan.json'), 'utf8');
  const broken = baseMap();
  broken.criteria['AC-01'].evidence[0].check = 'nope';
  broken.criteria['AC-09'] = { review: 'x' };
  const refused = await addTask(
    { title: 'Bad', root, options: addOptions({ acceptanceMap: JSON.stringify(broken) }) }, { planCheck: noCheck },
  );
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'INVALID_ACCEPTANCE_MAP');
  assert.match(refused.message, /AC-01.evidence\[0\].check: unknown check/);
  assert.match(refused.message, /AC-09: no criterion has this id/);
  assert.equal(fs.readFileSync(ai('master_plan.json'), 'utf8'), before);
  const noCriteria = await addTask(
    { title: 'None', root, options: { verify: 'true', files: 'a.ts', acceptanceMap: text } }, { planCheck: noCheck },
  );
  assert.equal(noCriteria.ok, false);
  assert.match(noCriteria.message, /acceptance criteria/);
  const noFile = await addTask(
    { title: 'Gone', root, options: addOptions({ acceptanceMap: path.join(root, 'gone.json') }) },
    { planCheck: noCheck },
  );
  assert.match(noFile.message, /gone\.json/);
  assert.equal(fs.readFileSync(ai('master_plan.json'), 'utf8'), before);
  const plain = await addTask({ title: 'Plain', root, options: addOptions({}) }, { planCheck: noCheck });
  assert.equal('acceptanceMap' in plain.result.task, false);

  // plan edit by the architect: applied now, refused when invalid, and undone from the digest.
  writePlan([withMap('t1', { notes: 'n' }), task('t2', { notes: 'n' })]);
  const grown = baseMap();
  grown.criteria['AC-03'] = { review: 'A reviewer reads the message.' };
  const edited = editPlanDirect(root, { taskId: 't1', acceptanceMap: grown, reason: 'cover AC-03' });
  assert.equal(isRefusal(edited), false, JSON.stringify(edited));
  assert.deepEqual(taskOf('t1').acceptanceMap, grown);
  const invalid = editPlanDirect(root, {
    taskId: 't1', acceptanceMap: { checks: {}, criteria: { 'AC-77': { review: 'x' } } }, reason: 'bad',
  });
  assert.equal(isRefusal(invalid), true);
  assert.match(invalid.message, /AC-77/);
  const editEntry = listDigest(root, {}).value.entries.find((e) => e.ref === edited.id);
  assert.equal(undoDigestEntry(root, editEntry.id, 'Ann').ok, true);
  assert.deepEqual(taskOf('t1').acceptanceMap, baseMap());
  // A task without criteria cannot take a map.
  const none = editPlanDirect(root, { taskId: 't2', acceptanceMap: baseMap(), reason: 'no criteria' });
  assert.equal(isRefusal(none), true);
  assert.equal('acceptanceMap' in taskOf('t2'), false);

  // Loosening proposals are held as H12 before any model call.
  writePlan([withMap('t1'), task('t2', { notes: 'old' })]);
  const fewerTests = baseMap();
  fewerTests.criteria['AC-01'].evidence[0].tests = ['accepts valid'];
  const otherRun = baseMap();
  otherRun.checks.login.run = 'true';
  const toReview = baseMap();
  toReview.criteria['AC-02'] = { review: 'A person checks the lock.' };
  const loose = [fewerTests, otherRun, toReview].map((acceptanceMap, i) => {
    const filed = proposePlanChange(root, { taskId: 't1', acceptanceMap, reason: `loosen ${i}` });
    assert.equal(isRefusal(filed), false, JSON.stringify(filed));
    return filed.id;
  });
  const held = await runReviews(root, { deps: { complete } });
  assert.equal(approveAll.calls, 0, 'no reviewer call for a loosening map');
  for (const id of loose) {
    const out = held.find((o) => o.ref === id);
    assert.equal(out.result, 'held', id);
    assert.equal(out.reason, 'needs-owner');
  }
  const stored = loadPlanChanges(root).changes.filter((c) => loose.includes(c.id));
  assert.ok(stored.every((c) => c.status === 'proposed' && c.review?.held === true));
  assert.deepEqual(taskOf('t1').acceptanceMap, baseMap());
  // The held record carries every reason, and plan list shows them.
  const withNote = stored.filter((c) => typeof c.review.note === 'string' && c.review.note.length > 0);
  assert.equal(withNote.length, loose.length);
  assert.ok(stored.every((c) => c.review.note.length <= 300));
  assert.match(stored.find((c) => c.id === loose[0]).review.note, /AC-01/);
  assert.equal(held.find((o) => o.ref === loose[0]).note, stored.find((c) => c.id === loose[0]).review.note);
  const printed = [];
  const realLog = console.log;
  console.log = (...args) => printed.push(args.join(' '));
  try {
    await runPlanList(root, { status: 'proposed' });
  } finally {
    console.log = realLog;
  }
  for (const c of stored) assert.ok(printed.join('\n').includes(c.review.note), c.id);

  // Bulk approval skips them, and a notes change on a task without a map is still low risk.
  const notesOnly = proposePlanChange(root, { taskId: 't2', notes: 'new', reason: 'notes' });
  const low = lowRiskItems(root).changes.map((c) => c.id);
  assert.deepEqual(low, [notesOnly.id]);
  const bulk = bulkApprove(root, undefined, { by: 'Ann' });
  assert.deepEqual(bulk.batch.items.map((i) => i.ref), [notesOnly.id]);
  assert.ok(loadPlanChanges(root).changes.filter((c) => loose.includes(c.id)).every((c) => c.status === 'proposed'));
  assert.deepEqual(taskOf('t1').acceptanceMap, baseMap());

  // A proposal that only adds is reviewed normally, also on a task in progress, and undo restores the map.
  const added = baseMap();
  added.criteria['AC-03'] = { review: 'A reviewer judges the wording.' };
  const adding = proposePlanChange(root, { taskId: 't1', acceptanceMap: added, reason: 'cover AC-03' });
  assert.equal(isRefusal(adding), false, JSON.stringify(adding));
  const plan = readPlan();
  plan.milestones[0].tasks[0].status = 'in_progress';
  fs.writeFileSync(ai('master_plan.json'), JSON.stringify(plan));
  const reviewed = await runReviews(root, { ids: [adding.id], deps: { complete } });
  assert.equal(approveAll.calls, 1);
  assert.equal(reviewed[0].result, 'approved', JSON.stringify(reviewed));
  assert.deepEqual(taskOf('t1').acceptanceMap, added);
  const entry = listDigest(root, {}).value.entries.find((e) => e.ref === adding.id);
  assert.equal(undoDigestEntry(root, entry.id, 'Ann').ok, true);
  assert.deepEqual(taskOf('t1').acceptanceMap, baseMap());

  // An undo that fails leaves the map as the change set it, and the change stays approved.
  writePlan([withMap('t6', { notes: 'n' })]);
  const both = editPlanDirect(root, { taskId: 't6', acceptanceMap: added, notes: 'new', reason: 'map and notes' });
  assert.equal(isRefusal(both), false, JSON.stringify(both));
  const bothEntry = listDigest(root, {}).value.entries.find((e) => e.ref === both.id);
  const edit = readPlan();
  edit.milestones[0].tasks[0].notes = 'edited by hand';
  fs.writeFileSync(ai('master_plan.json'), JSON.stringify(edit));
  assert.equal(undoDigestEntry(root, bothEntry.id, 'Ann').ok, false);
  assert.deepEqual(taskOf('t6').acceptanceMap, added);
  assert.equal(taskOf('t6').notes, 'edited by hand');
  assert.equal(loadPlanChanges(root).changes.find((c) => c.id === both.id).status, 'applied');
  const mapEdit = readPlan();
  mapEdit.milestones[0].tasks[0].notes = 'new';
  mapEdit.milestones[0].tasks[0].acceptanceMap = baseMap();
  fs.writeFileSync(ai('master_plan.json'), JSON.stringify(mapEdit));
  assert.equal(undoDigestEntry(root, bothEntry.id, 'Ann').ok, false);
  assert.equal(taskOf('t6').notes, 'new');
  assert.deepEqual(taskOf('t6').acceptanceMap, baseMap());

  // Approval after a criterion changed is refused.
  writePlan([withMap('t3')]);
  const pending = proposePlanChange(root, { taskId: 't3', acceptanceMap: added, reason: 'cover AC-03' });
  assert.equal(isRefusal(pending), false, JSON.stringify(pending));
  const changed = readPlan();
  changed.milestones[0].tasks[0].acceptanceCriteria = [criteria[0], criteria[1], 'AC-04: Something else'];
  fs.writeFileSync(ai('master_plan.json'), JSON.stringify(changed));
  const late = decidePlanChange(root, pending.id, 'approved', { via: 'cli' });
  assert.equal(isRefusal(late), true);
  assert.match(late.message, /AC-03/);
  assert.deepEqual(taskOf('t3').acceptanceMap, baseMap());

  // A task without a map: a map proposal adds one, and nothing else about it changes.
  writePlan([task('t4', { acceptanceCriteria: criteria })]);
  const first = proposePlanChange(root, { taskId: 't4', acceptanceMap: baseMap(), reason: 'first map' });
  assert.equal(isRefusal(first), false);
  const firstRun = await runReviews(root, { ids: [first.id], deps: { complete } });
  assert.equal(firstRun[0].result, 'approved', JSON.stringify(firstRun));
  assert.deepEqual(taskOf('t4').acceptanceMap, baseMap());
  console.log('acceptance map plan ok');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
