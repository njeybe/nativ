// Plain explanations: each request command and MCP tool takes one. A bad one is refused before anything
// is filed; a good one is saved with the request; a missing one still files and shows a note.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runLearnPropose } from '../src/commands/learn.ts';
import { runPlanPropose } from '../src/commands/plan.ts';
import { runTaskEscalate } from '../src/commands/task/task-escalate.ts';
import { registerPlanTools } from '../src/mcp/tools-plan.ts';
import { checkExplainValue, NO_EXPLANATION_NOTE, readExplainArg } from '../src/app/index.ts';
import { explanationPath } from '../src/modules/governance/index.ts';
import { loadLearnings } from '../src/core/learnings.ts';
import { loadPlanChanges } from '../src/core/plan-changes.ts';

delete process.env.NATIV_ROLE;
delete process.env.NATIV_AGENT_ID;

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-explain-requests-'));
fs.mkdirSync(path.join(root, '.ai'), { recursive: true });
const planFile = path.join(root, '.ai', 'master_plan.json');
const readPlan = () => JSON.parse(fs.readFileSync(planFile, 'utf8'));
const taskStatus = (id) => readPlan().milestones[0].tasks.find((t) => t.id === id).status;
const task = (id) => ({
  id, title: id, description: '', assignedSubagent: 'backend', dependencies: [], targetFiles: ['a.ts'],
  status: 'pending', verificationCommand: 'true', notes: '',
});
const ids = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'e1', 'e2', 'e3'];
fs.writeFileSync(planFile, JSON.stringify({
  version: '1.0.0', projectName: 'demo', lastUpdated: '2026-01-01T00:00:00.000Z',
  overallStatus: 'in_progress', activeMilestoneId: 'm1',
  milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: ids.map(task) }],
}));

const plain = {
  question: 'Should we keep both carts when a shopper signs in?',
  yesEffect: 'Items from the guest cart are added to the saved cart.',
  noEffect: 'The saved cart replaces the guest cart, as it does today.',
  yesLabel: 'Keep both carts',
  noLabel: 'Keep only the saved cart',
  riskLevel: 'medium',
  riskReason: 'A shopper could see an item they did not expect at checkout.',
  reversible: 'partly',
  reversibleNote: 'Merged items stay in the cart until the shopper removes them.',
  advice: 'yes',
  adviceReason: 'The shop team reviewed this case and prefers keeping both carts.',
};
// Two bad fields: a question with a task id, and an advice value outside the choices.
const bad = { ...plain, question: 'Use task-12?', advice: 'maybe' };

const learnings = () => loadLearnings(root).learnings.length;
const changes = () => loadPlanChanges(root).changes.length;
const savedEntries = () => {
  const file = explanationPath(root);
  const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  return raw.trim() ? JSON.parse(raw).entries : [];
};
const savedCount = (kind) => savedEntries().filter((e) => e.kind === kind).length;

// Runs a command with its output captured; returns what went to stderr and the exit code.
async function run(fn) {
  const stderr = [];
  const { error, log } = { error: console.error, log: console.log };
  console.error = (...args) => stderr.push(args.join(' '));
  console.log = () => {};
  process.exitCode = undefined;
  try {
    await fn();
  } finally {
    console.error = error;
    console.log = log;
  }
  const code = process.exitCode;
  process.exitCode = undefined;
  return { stderr: stderr.join('\n'), code };
}

// --- The shared reader and checker ---
assert.deepEqual(readExplainArg(), {});
assert.deepEqual(checkExplainValue(undefined), {});
assert.deepEqual(readExplainArg(JSON.stringify(plain)).explanation, plain);

const file = path.join(root, 'explain.json');
fs.writeFileSync(file, JSON.stringify(plain));
assert.deepEqual(readExplainArg(file).explanation, plain);

assert.match(readExplainArg(JSON.stringify(bad)).error, /Not filed[\s\S]*question[\s\S]*advice/);
assert.match(readExplainArg('{ not json').error, /not valid JSON/);
assert.match(readExplainArg(path.join(root, 'missing.json')).error, /Cannot read the explanation file/);
assert.match(checkExplainValue('text').error, /Not filed/);
assert.match(NO_EXPLANATION_NOTE, /no plain explanation yet/i);
assert.match(NO_EXPLANATION_NOTE, /question, yesEffect, noEffect/);

// --- learn propose: invalid is not filed, valid is saved, missing is filed with a note ---
{
  const before = learnings();
  const refused = await run(() => runLearnPropose('Keep carts small', root, { explain: JSON.stringify(bad) }));
  assert.equal(learnings(), before);
  assert.match(refused.stderr, /Not filed/);
  assert.equal(refused.code, 1);

  const kept = savedCount('lesson');
  const valid = await run(() => runLearnPropose('Keep carts small', root, { explain: JSON.stringify(plain) }));
  assert.equal(learnings(), before + 1);
  assert.equal(savedCount('lesson'), kept + 1);
  assert.doesNotMatch(valid.stderr, /no plain explanation yet/i);
  assert.equal(valid.code, undefined);

  const missing = await run(() => runLearnPropose('Keep carts tidy', root, {}));
  assert.equal(learnings(), before + 2);
  assert.equal(savedCount('lesson'), kept + 1);
  assert.match(missing.stderr, /No plain explanation yet/);
}

// --- plan propose: the same three cases ---
{
  const before = changes();
  const refused = await run(() => runPlanPropose('p1', root, {
    reason: 'Keep both carts', notes: 'Keep both carts', explain: JSON.stringify(bad),
  }));
  assert.equal(changes(), before);
  assert.match(refused.stderr, /Not filed/);
  assert.equal(refused.code, 1);

  const kept = savedCount('plan-change');
  const valid = await run(() => runPlanPropose('p2', root, {
    reason: 'Keep both carts', notes: 'Keep both carts', explain: JSON.stringify(plain),
  }));
  assert.equal(changes(), before + 1);
  assert.equal(savedCount('plan-change'), kept + 1);
  assert.doesNotMatch(valid.stderr, /no plain explanation yet/i);

  const missing = await run(() => runPlanPropose('p3', root, { reason: 'Keep both carts', notes: 'Keep both carts' }));
  assert.equal(changes(), before + 2);
  assert.equal(savedCount('plan-change'), kept + 1);
  assert.match(missing.stderr, /No plain explanation yet/);
}

// --- task escalate: a refused explanation leaves the task pending; the other two block it ---
{
  const details = 'The cart rule is unclear for guests.';
  const args = { type: 'architectural_ambiguity', details, affected: 'api.json' };
  const refused = await run(() => runTaskEscalate('e1', root, { ...args, explain: JSON.stringify(bad) }));
  assert.equal(taskStatus('e1'), 'pending');
  assert.match(refused.stderr, /Not filed/);
  assert.equal(refused.code, 1);

  const kept = savedCount('escalation');
  await run(() => runTaskEscalate('e2', root, { ...args, explain: JSON.stringify(plain) }));
  assert.equal(taskStatus('e2'), 'blocked');
  assert.equal(savedCount('escalation'), kept + 1);

  const missing = await run(() => runTaskEscalate('e3', root, args));
  assert.equal(taskStatus('e3'), 'blocked');
  assert.equal(savedCount('escalation'), kept + 1);
  assert.match(missing.stderr, /No plain explanation yet/);
}

// --- MCP tools: learn_propose and plan_propose take an explain object ---
const tools = {};
registerPlanTools({
  targetDir: root,
  registerNativTool: (name, _meta, handler) => { tools[name] = handler; },
});
const text = (res) => res.content.map((c) => c.text).join('\n');

{
  const before = learnings();
  const refused = await tools.learn_propose({ insight: 'Keep carts small', explain: bad });
  assert.equal(refused.isError, true);
  assert.match(text(refused), /Not filed/);
  assert.equal(learnings(), before);

  const kept = savedCount('lesson');
  const valid = await tools.learn_propose({ insight: 'Keep carts small', explain: plain });
  assert.notEqual(valid.isError, true);
  assert.equal(learnings(), before + 1);
  assert.equal(savedCount('lesson'), kept + 1);

  const missing = await tools.learn_propose({ insight: 'Keep carts tidy' });
  assert.notEqual(missing.isError, true);
  assert.match(JSON.parse(text(missing)).explanationNote, /No plain explanation yet/);
  assert.equal(learnings(), before + 2);
}

{
  const before = changes();
  const change = { taskId: 'p4', reason: 'Keep both carts', notes: 'Keep both carts' };
  const refused = await tools.plan_propose({ ...change, explain: bad });
  assert.equal(refused.isError, true);
  assert.match(text(refused), /Not filed/);
  assert.equal(changes(), before);

  const kept = savedCount('plan-change');
  const valid = await tools.plan_propose({ ...change, taskId: 'p5', explain: plain });
  assert.notEqual(valid.isError, true);
  assert.equal(changes(), before + 1);
  assert.equal(savedCount('plan-change'), kept + 1);

  const missing = await tools.plan_propose({ ...change, taskId: 'p6' });
  assert.notEqual(missing.isError, true);
  assert.match(JSON.parse(text(missing)).explanationNote, /No plain explanation yet/);
  assert.equal(changes(), before + 2);
}

fs.rmSync(root, { recursive: true, force: true });
console.log('explain requests: ok');
