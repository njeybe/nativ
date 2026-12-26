// Studio explanations API: reads per record, requests that answer at once, one write per record, and stale records.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { handleExplanationRequest, handleExplanations } from '../src/server/routes/explain-routes.ts';
import { STUDIO_API_SCHEMAS } from '../src/modules/studio-api/index.ts';
import { loadSubject, subjectKey, writeExplanation } from '../src/modules/execution/index.ts';
import { readExplanationRecord } from '../src/modules/governance/index.ts';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ok  ${name}`);
  } catch (err) {
    failures++;
    console.error(`  FAIL ${name}\n${err.stack ?? err}`);
  }
}

const PLAIN = {
  question: 'Should the blocked task be retried?',
  yesEffect: 'The task runs again with the same checks.',
  noEffect: 'The task stays blocked until someone changes it.',
  yesLabel: 'Retry the task',
  noLabel: 'Keep it blocked',
  riskLevel: 'low',
  riskReason: 'The checks still run before anything is kept.',
  reversible: 'yes',
  reversibleNote: 'A blocked task can be blocked again.',
  advice: 'none',
  adviceReason: '',
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-explain-api-'));
fs.mkdirSync(path.join(root, '.ai'));
const planFile = path.join(root, '.ai', 'master_plan.json');

function writePlan(notes) {
  const task = {
    id: 't1', title: 'Retry the sync', description: '', assignedSubagent: 'backend', dependencies: [],
    targetFiles: ['a.ts'], status: 'blocked', verificationCommand: 'true', notes,
  };
  fs.writeFileSync(planFile, JSON.stringify({
    version: '1.0.0',
    projectName: 'demo',
    lastUpdated: '2026-01-01T00:00:00.000Z',
    overallStatus: 'in_progress',
    activeMilestoneId: 'm1',
    milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [task] }],
  }));
}
writePlan('First try failed.');

// The real writer runs; only the architect call is scripted.
const fakeComplete = async () => ({ provider: 'fake', model: 'fake-model', text: JSON.stringify(PLAIN) });
const realWriter = (dir, subject, opts) => writeExplanation(dir, subject, { ...opts, complete: fakeComplete });
const failingWriter = async () => {
  throw new Error('provider timed out with a key sk-test-123');
};

/** Polls the read until the background write for the record has finished. */
async function settle(id = 't1') {
  for (let i = 0; i < 100; i++) {
    const item = handleExplanations(root, new URLSearchParams(`kind=release&ids=${id}`)).explanations[0];
    if (!item.pending) return item;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('the background write did not finish');
}

function readItem(id = 't1') {
  const reply = handleExplanations(root, new URLSearchParams(`kind=release&ids=${id}`));
  return { reply, item: reply.explanations[0] };
}

function expectHttp(fn, status, code) {
  assert.throws(fn, (err) => err.status === status && err.code === code);
}

console.log('studio explanations api');

await test('a record with no saved explanation reads as none and matches the schema', () => {
  const { reply, item } = readItem();
  assert.ok(STUDIO_API_SCHEMAS['GET /api/pipeline/explanations'].safeParse(reply).success);
  assert.equal(item.state, 'none');
  assert.equal(item.explanation, null);
  assert.equal(item.author, null);
  assert.equal(item.pending, false);
});

await test('a bad kind, a missing id or too many ids are refused by name', () => {
  expectHttp(() => handleExplanations(root, new URLSearchParams('kind=nope&ids=t1')), 400, 'VALIDATION_ERROR');
  expectHttp(() => handleExplanations(root, new URLSearchParams('kind=release')), 400, 'VALIDATION_ERROR');
  const many = Array.from({ length: 101 }, (_, i) => `t${i}`).join(',');
  expectHttp(() => handleExplanations(root, new URLSearchParams(`kind=release&ids=${many}`)), 400, 'VALIDATION_ERROR');
  expectHttp(() => handleExplanationRequest(root, { kind: 'release', id: 't1', again: 'yes' }), 400, 'VALIDATION_ERROR');
});

await test('a request for a record that does not exist is refused', () => {
  expectHttp(
    () => handleExplanationRequest(root, { kind: 'release', id: 'missing' }, { write: realWriter }),
    400, 'RECORD_NOT_FOUND',
  );
});

await test('a request answers at once, and a second one for the same record reports running', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const write = async (dir, subject, opts) => {
    await gate;
    return realWriter(dir, subject, opts);
  };
  const first = handleExplanationRequest(root, { kind: 'release', id: 't1' }, { write });
  assert.ok(STUDIO_API_SCHEMAS['POST /api/pipeline/explanations/request'].safeParse(first).success);
  assert.equal(first.status, 'queued');
  const second = handleExplanationRequest(root, { kind: 'release', id: 't1' }, { write });
  assert.equal(second.status, 'running');
  assert.equal(readItem().item.pending, true);
  release();
  const done = await settle();
  assert.equal(done.state, 'current');
  assert.equal(done.explanation.question, PLAIN.question);
  assert.equal(done.author.role, 'architect');
  assert.equal(done.author.from, 'review');
  assert.ok(STUDIO_API_SCHEMAS['GET /api/pipeline/explanations'].safeParse(readItem().reply).success);
});

await test('a current explanation answers without a write; again asks for a simpler one from it', async () => {
  const idle = handleExplanationRequest(root, { kind: 'release', id: 't1' }, { write: failingWriter });
  assert.equal(idle.status, 'current');
  const calls = [];
  const write = (dir, subject, opts) => {
    calls.push(opts);
    return realWriter(dir, subject, opts);
  };
  const again = handleExplanationRequest(root, { kind: 'release', id: 't1', again: true }, { write });
  assert.equal(again.status, 'queued');
  await settle();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].from, 'rewrite');
  assert.equal(calls[0].previous.question, PLAIN.question);
});

await test('a changed record reads as stale until a new explanation is written', async () => {
  writePlan('The sync was retried by hand.');
  const { item } = readItem();
  assert.equal(item.state, 'stale');
  assert.equal(item.explanation, null);
  const subject = loadSubject(root, 'release', 't1');
  assert.ok(readExplanationRecord(root, subjectKey(subject)) === null);
});

await test('a failed write is shown on the next read and cleared by a good one', async () => {
  const queued = handleExplanationRequest(root, { kind: 'release', id: 't1' }, { write: failingWriter });
  assert.equal(queued.status, 'queued');
  const failed = await settle();
  assert.equal(failed.failure, 'The explanation was not written. Ask again to retry.');
  assert.ok(!failed.failure.includes('sk-test'));
  handleExplanationRequest(root, { kind: 'release', id: 't1' }, { write: realWriter });
  const good = await settle();
  assert.equal(good.failure, null);
  assert.equal(good.state, 'current');
});

fs.rmSync(root, { recursive: true, force: true });

if (failures > 0) {
  console.error(`${failures} failed`);
  process.exit(1);
}
