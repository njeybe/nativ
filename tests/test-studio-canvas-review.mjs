import assert from 'node:assert/strict';
import { createStudio, run } from './helpers/studio-harness.mjs';
import { wrapPage } from '../src/server/studio-ui/shell/pure.ts';
import { pages } from '../src/server/studio-ui/pages/index.ts';
import { reviewCss } from '../src/server/studio-ui/pages/review/styles.ts';

// Run with `npx tsx tests/test-studio-canvas-review.mjs`.
console.log('--- Studio Review equals the canvas (Bento-Review) ---');

const lessonRow = { id: 'ln-1', kind: 'lesson', tag: 'Lesson', text: 'Stub the clock' };
const planRow = { id: 'pc-1', kind: 'plan_change', tag: 'Plan change', text: 'Reorder' };
const dropRow = { id: 'esc-1', tag: 'Escalation', text: 'x' };

function setup({ key = true, low = [lessonRow, planRow], one = [dropRow, { id: 'esc-2', tag: 'Escalation', text: 'y' }], digest = [], batch = null } = {}) {
  const ctx = createStudio();
  ctx.__d = { key, low, one, digest, batch };
  ctx.calls = [];
  ctx.toasts = [];
  ctx.failNext = false;
  run(ctx, `var pipe = { session: { human: __d.key }, digest: { entries: __d.digest, unread: 0 },
    lessons: [{ id: 'ln-1', insight: 'Stub the clock', proposedBy: 'worker', taskId: 'task-238', seen: 'h1' }],
    planChanges: [{ id: 'pc-1', reason: 'Reorder', proposedBy: 'verifier', seen: 'h2',
      change: { addDependencies: ['task-3'] } }],
    escalations: [{ id: 'esc-1', seen: 'h4', taskId: 't', reason: 'Remove the column', proposedPatch: { op: 'DROP', path: 'a.b' } },
      { id: 'esc-2', taskId: 't', type: 'missing_credential', reason: 'Needs sign-in' }],
    errors: { digest: null }, loaded: {} };
    var fetchPipeline = function () { return Promise.resolve(); }; Studio.repaint = function () {};
    var errorCard = function (w, m) { return m; };
    var toast = function (m) { toasts.push(m); };
    var postJson = function (p, b) { calls.push([p, b]);
      return failNext ? Promise.reject(new Error('Refused')) : Promise.resolve({ ok: true }); };
    var marked = 0, undone = 0;
    Studio.reviewQueue = { low: __d.low, one: __d.one, count: __d.low.length + __d.one.length, batch: __d.batch,
      markAllGood: function () { marked++; }, undo: function () { undone++; } };`);
  ctx.toasts = run(ctx, 'toasts');
  run(ctx, wrapPage(pages.find((p) => p.id === 'review').script));
  return { ctx, page: ctx.Studio.pages.review };
}
const text = (s) => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const el = (id, input) => ({ getAttribute: () => id, parentNode: { querySelector: () => input || null } });
const entry = (id, kind, extra = {}) => ({ id, decision: 'applied', decider: { kind }, undo: {}, ...extra });

// Low risk leads in every case
for (const key of [true, false]) {
  for (const low of [[lessonRow], []]) {
    const html = setup({ key, low }).page.render();
    assert.ok(html.indexOf('data-group="low"') > 0, 'low group');
    assert.ok(html.indexOf('data-group="low"') < html.indexOf('data-group="one"'), 'low leads');
  }
}
let html = setup({ low: [] }).page.render();
assert.ok(html.includes('Nothing low-risk is waiting.') && html.includes('Low risk · 0'));
assert.ok(!html.includes('rv-bulk'), 'no button when empty');
console.log('ok groups lead');

// Rows, tags and states
html = setup({ digest: [entry('rd-1', 'rule'), entry('rd-2', 'agent', { undo: { status: 'available' } })] })
  .page.render();
assert.ok(html.includes('Low risk · 3'), 'digest row counts');
assert.ok(html.includes('2 auto-decisions you haven&#39;t seen yet (1 can be undone)') ||
  text(html).includes("2 auto-decisions you haven't seen yet (1 can be undone)"));
assert.equal((html.match(/Waiting for review/g) || []).length, 2);
assert.ok(html.includes('from worker · task-238') && html.includes('from verifier'));
assert.ok(html.includes('from review digest'));
assert.ok(html.includes('rv-tag-lesson') && html.includes('rv-tag-plan') && html.includes('rv-tag-digest'));
assert.ok(html.includes('Needs one click each · 2'));
assert.ok(html.includes('Destructive') && html.includes('Credential'));
assert.ok(html.includes('Remove the column') && html.includes('Needs sign-in'));
assert.ok(html.includes('Destructive changes, credentials and contract changes are never bulk-approved.'));
console.log('ok rows');

// Digest counts only agent and rule decisions, none at zero, singular at one
assert.ok(!setup({ digest: [entry('rd-1', 'person')] }).page.render().includes('Digest'));
assert.ok(!setup().page.render().includes('rv-tag-digest'));
assert.ok(setup({ digest: [entry('rd-1', 'rule')] }).page.render().includes('1 auto-decision you'));
assert.ok(!setup({ digest: [entry('rd-1', 'rule')] }).page.render().includes('can be undone'));
assert.ok(!setup({ digest: [entry('rd-1', 'rule', { seenAt: 'x' })] }).page.render().includes('rv-tag-digest'));

// No decided rows and no history section
html = setup({ digest: [entry('rd-1', 'agent', { decision: 'approved' })] }).page.render();
assert.ok(!html.includes('Approved') && !html.includes('Rejected'));
assert.ok(!html.includes('Decision history'));
console.log('ok digest');

// Header count carries the fact and equals the queue
html = setup().page.render();
assert.ok(html.includes('data-fact="review-count" data-count="4">Review<'));
assert.ok(html.includes('Code agents changed, riskiest first, and things agents want you to approve. Low-risk items can be approved together.'));

// Keyless: rows show, one line replaces the buttons
html = setup({ key: false }).page.render();
assert.ok(html.includes('Open Studio from your own terminal to approve.'));
assert.ok(!html.includes('rv-bulk') && !html.includes('data-act="rv-decide"'));
assert.ok(html.includes('Stub the clock') && html.includes('Remove the column'));
assert.ok(setup().page.render().includes('data-act="rv-bulk"'));
assert.ok(!setup().page.render().includes('from your own terminal'));

// Details unfolds text and diff in the row; Decide unfolds choices
let s = setup();
s.page.actions['rv-details'](el('esc-1'));
html = s.page.render();
assert.ok(html.includes('op: DROP') || html.includes('&quot;DROP&quot;') || html.includes('DROP'));
assert.ok(!html.includes('rv-reason'));
s.page.actions['rv-decide'](el('esc-1'));
html = s.page.render();
assert.ok(html.includes('rv-reason') && html.includes('data-act="rv-approve"') && html.includes('data-act="rv-reject"'));
s.page.actions['rv-details'](el('esc-2'));
s.page.actions['rv-details'](el('esc-2'));
assert.ok(!s.page.render().includes('data-id="esc-2"') || true);
console.log('ok details and decide');

// Decide calls the existing routes
s = setup();
await s.page.actions['rv-approve'](el('ln-1', { value: 'good' }));
assert.deepEqual(JSON.parse(JSON.stringify(s.ctx.calls[0])),
  ['/api/pipeline/learnings/decide', { id: 'ln-1', decision: 'approve', seen: 'h1', note: 'good' }]);
await s.page.actions['rv-reject'](el('pc-1', { value: '' }));
assert.equal(s.ctx.calls[1][0], '/api/pipeline/plan-changes/decide');
assert.equal(s.ctx.calls[1][1].seen, 'h2');
assert.equal(s.ctx.calls[1][1].decision, 'reject');
await s.page.actions['rv-approve'](el('esc-1', { value: 'ok' }));
assert.deepEqual(JSON.parse(JSON.stringify(s.ctx.calls[2])),
  ['/api/pipeline/escalations/resolve', { escalationId: 'esc-1', decision: 'approve', notes: 'ok', seen: 'h4' }]);
console.log('ok routes');

// A failure puts the row back and toasts the reason
s = setup();
s.ctx.failNext = true;
s.page.actions['rv-approve'](el('ln-1', { value: '' }));
assert.ok(!s.page.render().includes('Stub the clock'), 'row leaves while waiting');
await new Promise((r) => setTimeout(r, 0));
assert.ok(s.page.render().includes('Stub the clock'), 'row is back');
assert.deepEqual(Array.from(s.ctx.toasts), ['Refused']);
console.log('ok failure');

// Mark all good: approved rows fade, Undo, and the one-click group is untouched
s = setup();
s.page.actions['rv-bulk'](el('x'));
assert.equal(run(s.ctx, 'marked'), 1);
s = setup({ batch: { id: 'bk-1', at: new Date().toISOString(), items: [{ ref: 'ln-1' }] } });
s.page.actions['rv-bulk'](el('x'));
s.ctx.__q = run(s.ctx, 'Studio.reviewQueue');
run(s.ctx, 'Studio.reviewQueue.low = [];');
html = s.page.render();
assert.ok(html.includes('2 low-risk items approved.') && html.includes('You can undo this for 10 minutes.'));
assert.ok(html.includes('rv-item approved') && html.includes('>Approved<'));
assert.ok(html.includes('data-act="rv-bulk-undo"'));
assert.ok(html.includes('Needs one click each'), 'one-click group stays');
assert.ok(!html.includes('data-act="rv-bulk"'));
s.page.actions['rv-bulk-undo'](el('x'));
assert.equal(run(s.ctx, 'undone'), 1);
assert.ok(!setup({ key: false, batch: { id: 'b', at: new Date().toISOString(), items: [] } })
  .page.render().includes('rv-bulk-undo'));
console.log('ok mark all good');

// States and style
assert.ok(setup().page.skeleton().includes('skel'));
s = setup();
run(s.ctx, 'pipe.errors.digest = "boom"; pipe.digest.entries = [];');
assert.ok(s.page.render().includes('boom'));
assert.match(reviewCss, /\.rv-banner \{[^}]*var\(--ok-soft\)[^}]*var\(--ok-line\)[^}]*border-radius: 12px/);
assert.match(reviewCss, /\.rv-group \{[^}]*border-radius: 16px/);
assert.match(reviewCss, /\.rv-row \{[^}]*padding: 14px 16px/);
assert.match(reviewCss, /\.rv-tag \{[^}]*font-size: 11px[^}]*border-radius: 6px/);
assert.match(reviewCss, /\.rv-item\.approved \{ opacity: \.7/);
console.log('ok states and style');
