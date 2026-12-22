import assert from 'node:assert/strict';
import { createStudio, run } from './helpers/studio-harness.mjs';
import { wrapPage } from '../src/server/studio-ui/shell/pure.ts';
import { pages } from '../src/server/studio-ui/pages/index.ts';
import { reviewScript } from '../src/server/studio-ui/pages/review/script.ts';
import { reviewQueueScript } from '../src/server/studio-ui/shell/review-queue.ts';
import { reviewPage } from '../src/server/studio-ui/pages/review/index.ts';

// Run with `npx tsx tests/test-studio-review-ui.mjs`.
console.log('--- Studio Review page: groups, bulk approval, decide and keyless variant ---');

assert.equal(reviewPage.id, 'review');
const ids = pages.map((p) => p.id);
assert.equal(ids.indexOf('review'), ids.indexOf('home') + 1, 'Review sits right after Home');
assert.ok(!reviewScript.includes('`') && !reviewScript.includes('${'));

const entry = (id, extra = {}) => ({
  id, at: '2026-11-19T14:02:00.000Z', kind: 'lesson', ref: 'ls-1', summary: `Summary ${id}`,
  decision: 'approved', decider: { kind: 'agent', role: 'architect', model: 'sonnet' },
  undo: { status: 'available' }, ...extra,
});

function load({ human = true, digest = [] } = {}) {
  const ctx = createStudio();
  ctx.calls = [];
  ctx.toasts = [];
  ctx.reply = () => Promise.resolve({ ok: true });
  ctx.__human = human;
  ctx.__digest = digest;
  run(ctx, `var pipe = { session: { human: __human }, digest: { entries: __digest, unread: 0 },
    lessons: [{ id: 'ls-1', status: 'proposed', insight: 'Use tabs', seen: 'h1', proposedBy: 'worker' }],
    planChanges: [
      { id: 'pc-1', status: 'proposed', change: { notes: 'x' }, reason: 'Reorder', seen: 'h2' },
      { id: 'pc-2', status: 'proposed', change: { dropTask: 'task-1' }, reason: 'Drop it', seen: 'h3' },
      { id: 'pc-3', status: 'proposed', review: { held: true }, change: { notes: 'y' } }],
    escalations: [{ id: 'esc-1', type: 'missing_credential', reason: 'Needs a sign-in', seen: 'h4' }],
    errors: { digest: null }, loaded: {} };
    var fetchPipeline = function () { return Promise.resolve(); }; Studio.repaint = function () {};
    var errorCard = function (w, m) { return m; };
    var toast = function (m, k) { toasts.push([m, k]); };
    var postJson = function (p, b) { calls.push([p, b]); return reply(p); };
    var refreshUi = function () {};`);
  run(ctx, reviewQueueScript);
  run(ctx, wrapPage(pages.find((p) => p.id === 'review').script));
  return { ctx, page: ctx.Studio.pages.review, calls: ctx.calls, toasts: ctx.toasts };
}
const el = (id, input) => ({ getAttribute: () => id, parentNode: { querySelector: () => input || null } });
const tick = () => new Promise((r) => setTimeout(r, 0));

let s = load();
let html = s.page.render();
assert.ok(html.includes('Low risk · 2') && html.includes('Use tabs') && html.includes('Reorder'));
assert.ok(html.includes('data-act="rv-bulk"'));
assert.ok(html.includes('Needs one click each · 2'));
assert.ok(html.includes('Drop it') && html.includes('Needs a sign-in'));
assert.ok(html.includes('data-act="rv-details"') && html.includes('data-act="rv-decide"'));
assert.ok(html.includes('Credential') && html.includes('Plan change'));
// Drops, held items and escalations never reach the low-risk group.
const lowPart = html.split('Needs one click each')[0];
assert.ok(!lowPart.includes('Drop it') && !lowPart.includes('Needs a sign-in'));
assert.ok(!lowPart.includes('pc-3'));
assert.ok(html.includes('data-count="4">Review<'), 'header count equals the queue');
assert.equal(s.ctx.Studio.reviewQueue.count, 4);
assert.equal(s.ctx.Studio.reviewQueue.lowCount, 2);

// Mark all good: banner at once, request with the low ids only, rows approved and faded
s.ctx.reply = () => Promise.resolve({ ok: true, batchId: 'bk-1', approved: ['ls-1', 'pc-1'], skipped: [] });
s.page.actions['rv-bulk']();
html = s.page.render();
assert.ok(html.includes('2 low-risk items approved.'));
assert.ok(html.includes('rv-item approved') && html.includes('Approved'));
assert.ok(html.includes('Needs one click each · 2'), 'one-click group untouched');
await tick();
assert.equal(JSON.stringify(s.calls[0]), JSON.stringify(['/api/pipeline/review/bulk', { ids: ['ls-1', 'pc-1'] }]));
html = s.page.render();
assert.ok(html.includes('data-act="rv-bulk-undo"'));
assert.ok(!html.includes('data-act="rv-bulk"'));

// Undo clears the banner; an expired window clears it and tells the owner
s.page.actions['rv-bulk-undo']();
await tick();
assert.equal(s.calls[1][0], '/api/pipeline/review/bulk/undo');
assert.equal(s.calls[1][1].batchId, 'bk-1');
assert.ok(!s.page.render().includes('rv-bulk-undo'));
s.ctx.reply = () => Promise.resolve({ ok: true, batchId: 'bk-2', approved: ['ls-1'], skipped: [] });
s.page.actions['rv-bulk']();
await tick();
s.ctx.reply = () => Promise.reject(Object.assign(new Error('Undo window passed'), { code: 'UNDO_EXPIRED' }));
s.page.actions['rv-bulk-undo']();
await tick();
assert.ok(s.toasts.some((t) => t[0].includes('Undo window passed')));
assert.ok(!s.page.render().includes('data-undo'));

// A failed bulk request puts the rows back and tells the owner
const f = load();
f.ctx.reply = () => Promise.reject(new Error('Bulk refused'));
f.page.actions['rv-bulk']();
await tick();
assert.ok(f.page.render().includes('Low risk · 2'));
assert.ok(f.toasts.some((t) => t[0] === 'Bulk refused'));

// Decided entries are never open rows, however full the digest is
const decided = ['approved', 'rejected', 'applied'].map((d, i) => entry(`rd-${i}`,
  { decision: d, ref: ['ls-1', 'pc-1', 'pc-2'][i] }));
const d = load({ digest: decided });
const q = d.ctx.Studio.reviewQueue;
assert.equal(q.lowCount, 0);
assert.equal(q.oneCount, 1);
assert.equal(q.count, 1);
assert.ok(!d.page.render().includes('Rejected') && !d.page.render().includes('Decision history'));
assert.ok(d.page.render().includes('Low risk · 1') && d.page.render().includes('3 auto-decisions'));

// Decide: Details unfolds text, Decide unfolds choices, routes carry the seen hash and the reason
s = load();
s.page.actions['rv-details'](el('pc-2'));
html = s.page.render();
assert.ok(html.includes('dropTask: task-1'));
assert.ok(!html.includes('rv-reason'));
s.page.actions['rv-decide'](el('pc-2'));
assert.ok(s.page.render().includes('data-act="rv-approve"') && s.page.render().includes('rv-reason'));
s.page.actions['rv-approve'](el('pc-2', { value: 'fine' }));
assert.equal(JSON.stringify(s.calls[0]),
  JSON.stringify(['/api/pipeline/plan-changes/decide', { id: 'pc-2', decision: 'approve', seen: 'h3', note: 'fine' }]));
s.page.actions['rv-reject'](el('ls-1', { value: '' }));
assert.equal(s.calls[1][0], '/api/pipeline/learnings/decide');
assert.equal(s.calls[1][1].seen, 'h1');
s.page.actions['rv-approve'](el('esc-1', { value: '' }));
assert.equal(s.calls[2][0], '/api/pipeline/escalations/resolve');
assert.equal(s.calls[2][1].escalationId, 'esc-1');
assert.equal(s.calls[2][1].seen, 'h4');
await tick();

// A refused decision puts the row back with the reason
s = load();
s.ctx.reply = () => Promise.reject(new Error('Decision refused'));
s.page.actions['rv-approve'](el('ls-1', { value: '' }));
assert.ok(!s.page.render().includes('Use tabs'));
await tick();
assert.ok(s.page.render().includes('Use tabs'));
assert.ok(s.toasts.some((t) => t[0] === 'Decision refused'));

// Keyless: rows show, the buttons give way to one line
const k = load({ human: false });
html = k.page.render();
assert.ok(html.includes('Open Studio from your own terminal to approve.'));
assert.ok(!html.includes('data-act="rv-bulk"') && !html.includes('data-act="rv-decide"'));
assert.ok(html.includes('Use tabs') && html.includes('Drop it'));
assert.ok(html.indexOf('data-group="low"') < html.indexOf('data-group="one"'));

// Loading and error states
assert.ok(s.page.skeleton().includes('skel'));
const bad = load();
run(bad.ctx, 'pipe.errors.digest = "boom"');
assert.ok(bad.page.render().includes('boom'));
console.log('ok');
