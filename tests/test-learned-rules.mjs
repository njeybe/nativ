import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { proposeRule } from '../dist/app/learn.js';
import { draftAfterMining } from '../dist/app/lesson-draft.js';
import { checkRuleDraft, runProjectRules, baselinePath, loadRules } from '../dist/core/rules/run-rules.js';
import { bulkApprove } from '../dist/core/review/bulk.js';
import { runReviews } from '../dist/core/review/review-run.js';
import { EXPLAIN_SYSTEM, SYSTEM_PROMPTS } from '../dist/core/review/rubric.js';
import {
  decideLearning, learningsPath, learningsForTask, listLearnings, lessonContent,
  candidatesFile, loadCandidates, saveCandidates, retireCandidates,
} from '../dist/modules/learning/index.js';
import { projectConfigPath, addProjectRule } from '../dist/modules/settings/settings-write.js';

const rule = {
  check: 'imports', files: ['src/**', 'lib/**'], forbid: ['pg', 'sqlite'],
  reason: 'Keep drivers in models.', fix: 'Use the repository.',
};
const pass = { 'src/a.ts': 'export {};' };
const fail = { 'src/a.ts': "import db from 'pg';" };
const raw = { rule, examples: { pass, fail } };
const check = (data) => checkRuleDraft(data, 'RULE-001');
assert.equal(check(raw).ok, true);
for (const [data, pattern] of [
  [null, /rule/], [{ rule }, /examples/], [{ ...raw, rule: { ...rule, check: 'other' } }, /check/],
  [{ ...raw, rule: { ...rule, reason: '' } }, /reason/],
  [{ rule, examples: { pass: fail, fail } }, /pass/],
  [{ rule, examples: { pass, fail: pass } }, /fail/],
]) assert.match(check(data).reason, pattern);
for (const side of ['pass', 'fail']) {
  for (const files of [null, [], {}, { '/a.ts': '' }, { '../a': '' }, { 'C:\\a.ts': '' }, { a: 42 },
    { a: 'x'.repeat(2001) }, Object.fromEntries(Array.from('abcdef', (k) => [k, '']))]) {
    assert.match(check({ rule, examples: { pass, fail, [side]: files } }).reason, new RegExp(side));
  }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'learned-rules-'));
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data));
const owner = { kind: 'person', via: 'cli' };
const pm = { kind: 'agent', role: 'pm', provider: 'delegation', model: 'pm' };
const propose = (taskId, input = raw) => proposeRule({ dir: root, insight: 'Drivers', raw: input, taskId });
const approve = (l, d) => decideLearning(root, l.id, 'approved', '', lessonContent(l), undefined, d);

async function lifecycle() {
  const file = projectConfigPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  write(file, { other: true });
  const snapshot = () => [fs.readFileSync(file, 'utf8'), JSON.stringify(runProjectRules(root))];
  const before = snapshot();
  const unchanged = () => {
    assert.deepEqual(snapshot(), before);
    assert.equal(fs.existsSync(baselinePath(root)), false);
  };
  const first = (await propose('a')).learning;
  assert.equal(first.rule.rule.id, 'RULE-001');
  assert.match(first.details, /^imports \[warn\]/);
  const reordered = { ...rule, files: [...rule.files].reverse(), forbid: ['sqlite', 'pg'], fix: 'Use models.' };
  await propose('b', { ...raw, rule: reordered });
  const merged = (await propose('b')).learning;
  assert.equal(first.id, merged.id);
  assert.deepEqual(merged.evidence.map((e) => e.taskId), ['a', 'b']);
  unchanged();
  // A held record may get an explanation from a model; only a reviewer prompt counts as a review.
  const reviewerPrompts = new Set(Object.values(SYSTEM_PROMPTS));
  const sent = [];
  const reviewerCalls = () => sent.filter((system) => reviewerPrompts.has(system)).length;
  const emptyAnswer = async (_role, _root, req) => {
    sent.push(req.system);
    return { provider: 'fake', model: 'm', text: '' };
  };
  const failingAnswer = async (_role, _root, req) => {
    sent.push(req.system);
    throw new Error('explainer unavailable');
  };
  await runReviews(root, { kind: 'lesson', deps: { complete: emptyAnswer } });
  assert.equal(reviewerCalls(), 0);
  assert.ok(sent.every((system) => system === EXPLAIN_SYSTEM), 'only the explanation prompt was sent');
  assert.equal(listLearnings(root)[0].review.reason, 'needs-owner');
  unchanged();
  await runReviews(root, { kind: 'lesson', deps: { complete: failingAnswer } });
  assert.equal(reviewerCalls(), 0);
  assert.ok(sent.every((system) => system === EXPLAIN_SYSTEM), 'only the explanation prompt was sent');
  assert.equal(listLearnings(root)[0].review.reason, 'needs-owner');
  unchanged();
  for (const actor of [pm, { ...pm, delegationId: 'delegated' }, { kind: 'person', via: 'studio' }, undefined]) {
    assert.match(approve(first, actor), /only the owner/);
    unchanged();
  }
  bulkApprove(root, [first.id], { by: 'Owner' });
  assert.equal(listLearnings(root)[0].status, 'proposed');
  unchanged();
  assert.equal(decideLearning(root, first.id, 'rejected', '', undefined, 'Owner').status, 'rejected');
  assert.match((await propose('c')).reason, /rejected on .*90 days/);
  unchanged();
  const doc = JSON.parse(fs.readFileSync(learningsPath(root), 'utf8'));
  doc.learnings[0].decidedAt = new Date(Date.now() - 91 * 86400000).toISOString();
  write(learningsPath(root), doc);
  const second = (await propose('d')).learning;
  assert.equal(second.rule.rule.id, 'RULE-002');
  const approved = approve(second, owner);
  assert.equal(approved.status, 'approved');
  assert.equal(approved.effect, undefined);
  assert.deepEqual(loadRules(root), [second.rule.rule]);
  assert.equal(runProjectRules(root).open[0].rule.id, 'RULE-002');
  assert.deepEqual(learningsForTask(root, { targetFiles: ['src/a.ts'] }), []);
  assert.deepEqual(retireCandidates([{ ...approved, files: ['gone/'] }], 0, () => false), []);
  assert.match((await propose('e')).reason, /already enforced by RULE-002/);
  const other = (await propose('f', { ...raw, rule: { ...rule, forbid: ['pg'] } })).learning;
  assert.equal(addProjectRule(root, { ...rule, id: other.rule.rule.id }), null);
  assert.match(approve(other, owner), /already/);
  assert.equal(listLearnings(root).at(-1).status, 'proposed');
  assert.equal(fs.existsSync(baselinePath(root)), false);
  write(file, { rules: {} });
  assert.match(approve(other, owner), /list/);
  write(file, {});
}

async function drafting() {
  const valid = { ...raw, rule: { ...rule, mode: 'block', files: ['src/**'] } };
  const replies = ['Plain lesson', valid, valid, { rule, examples: { pass, fail: pass } }, '{"rule":', {}];
  const store = { rejected: {}, candidates: replies.map((_, i) => ({
    id: 'c' + i, fingerprint: 'fp' + i, kind: 'violation', area: 'src/', role: 'backend', codes: [],
    confidence: 0.9, evidence: [{ taskId: 't' + i, eventId: 'e' + i }], status: 'open',
  })) };
  const file = candidatesFile(root);
  saveCandidates(file, store);
  let calls = 0;
  await draftAfterMining(root, store, new Map(), async (prompt) => {
    assert.match(prompt, /design-tokens/);
    const reply = replies[calls++];
    return typeof reply === 'string' ? reply : JSON.stringify(reply);
  });
  assert.equal(calls, replies.length);
  const candidates = loadCandidates(file).candidates;
  assert.equal(candidates[1].learningId, candidates[2].learningId);
  assert.deepEqual(candidates.slice(-2).map((c) => c.status), ['open', 'open']);
  const lessons = listLearnings(root).filter((l) => l.source === 'suggested');
  assert.equal(lessons.length, 3);
  assert.equal(lessons[0].insight, 'Plain lesson');
  assert.equal(lessons[1].rule.rule.mode, 'warn');
  assert.deepEqual(lessons[1].evidence.map((e) => e.taskId), ['t1', 't2']);
  assert.equal(lessons[2].insight, rule.reason + ' ' + rule.fix);
}

try {
  fs.mkdirSync(path.join(root, '.ai'));
  write(path.join(root, '.ai', 'master_plan.json'), { projectName: 'test', milestones: [] });
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'src/a.ts'), fail['src/a.ts']);
  await lifecycle();
  await drafting();
  console.log('learned rules ok');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
