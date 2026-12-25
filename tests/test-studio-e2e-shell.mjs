import { doesNotThrow } from 'node:assert/strict';
import vm from 'node:vm';
import { markSvg } from '../dist/server/studio-ui/shell/brand.js';
import { paletteScript } from '../dist/server/studio-ui/shell/palette.js';
import { routerScript } from '../dist/server/studio-ui/shell/router.js';
import { runSuite, createStudio, loadModel, run, emoji } from './helpers/studio-e2e-fixture.mjs';

// Run with `npx tsx tests/test-studio-e2e-shell.mjs`.
// The shell file also counts the fixture checks made while the project is served.
await runSuite('Studio shell end-to-end', 'ALL STUDIO SHELL E2E TESTS PASSED', async ({ c, api, served }) => {
  const { ok, eq, match, no, same } = c;
  // 1. Served page: sidebar entries, removed pages, no simulation, scripts parse, no emojis, same origin.
  {
    const order = JSON.parse(/Studio\.order = (\[.*?\]);/.exec(served)[1]);
    same(order.filter((p) => p.nav !== false).map((p) => p.id), [
      'home', 'review', 'tasks', 'flow', 'agents',
      'worktrees', 'benchmarks', 'models', 'database'],
      'nine sidebar entries, the activity and scorecard pages are gone');
    ok(!order.some((p) => p.id === 'scorecard' || p.id === 'team'), 'no scorecard or team page');
    ok(!order.some((p) => p.id === 'activity'), 'no activity page is registered');
    same([...new Set(order.map((p) => p.group))].length, 3, 'three groups');
    const ctx = createStudio();
    loadModel(ctx, api);
    const side = run(ctx,
      'Studio.sidebarHtml({ model: Studio.model, view: "home", liveCount: 0 })');
    eq((side.match(/nav-glabel/g) || []).length, 0, 'no group headings in the flat list');
    eq((side.match(/data-go="/g) || []).length, 7, 'seven sidebar items');
    for (const gone of [
      'nav-pods', 'panel-pods', 'panel-canvas', 'nav-canvas', 'Play Simulation', '/api/pipeline/simulation/',
    ]) {
      ok(!served.includes(gone), `served page has no ${gone}`);
    }
    for (const id of ["home", "tasks", "flow", "agents"]) {
      ok(served.includes(`id="panel-${id}"`), `panel-${id} present`);
    }
    const scripts = [...served.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    ok(scripts.length > 0, 'inline scripts found');
    for (const code of scripts) doesNotThrow(() => new vm.Script(code), 'inline script parses');
    c.count++;
    no(served, emoji, 'served page has no emojis');
    const favicon = `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(markSvg)}">`;
    same([...served.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]), [favicon],
      'exactly one link: the Runner favicon data URI');
    no(served.replace(favicon, ''), /<link[^>]+href|<script[^>]+src=|@import/i, 'no linked or imported assets');
    no(served, /url\((?!"\/fonts\/|#)[^)]*\)/, 'the only url() loads are same-origin fonts or same-page #refs');
    no(served, /(?:src|href|action)="https?:\/\//i, 'no attribute loads another origin');
    no(served, /url\(\s*['"]?(?:https?:)?\/\//i, 'no css url() from another origin');
    no(scripts.join('\n'), /fetch\(\s*['"]https?:/, 'client fetches only same-origin paths');
    console.log('✔ Served page: 8 entries in 3 groups, removed pages gone, scripts parse, same origin');
  }

  // Quiet frame: no pulse strip, a hidden banner and a status region for screen readers.
  {
    ok(!served.includes('id="pulse"') && !served.includes('function pulseParts('), 'no pulse strip');
    ok(/<p class="banner" id="banner" role="alert" hidden>/.test(served), 'banner is hidden while live');
    ok(/id="live-status" role="status" aria-live="polite"/.test(served), 'live status region');
    console.log('✔ Frame: quiet while live');
  }

  // 7. Command palette keys, driven through the real handler in a stubbed page.
  {
    const ctx = createStudio();
    loadModel(ctx, api);
    const els = {};
    const mk = () => ({ hidden: true, innerHTML: '', value: '', textContent: '', listeners: {},
      addEventListener(t, f) { this.listeners[t] = f; }, setAttribute() {}, focus() {} });
    const docListeners = {};
    const opened = [];
    const went = [];
    Object.assign(ctx, {
      $: (id) => (els[id] ||= mk()),
      document: { activeElement: null, body: { contains: () => false }, querySelector: () => null,
        addEventListener: (t, f) => { docListeners[t] = f; } },
      openDetail: (id) => opened.push(id),
      closeDetail: () => {},
      repaintFor: () => {},
    });
    run(ctx, 'Studio.go = function (v) { __went.push(v); };');
    ctx.__went = went;
    run(ctx, `(function () { ${paletteScript}\n __pal = function () { return pal; }; })()`);
    const key = (k, extra = {}) => docListeners.keydown({ key: k, preventDefault() {}, ...extra });
    const sel = () => {
      const tag = [...els['pal-list'].innerHTML.matchAll(/<li[^>]*>/g)]
        .map((m) => m[0]).find((t) => t.includes('aria-selected="true"'));
      return Number(/data-i="(\d+)"/.exec(tag)[1]);
    };
    const items = run(ctx, 'Studio.paletteItems("")').map((i) => (i.page ? i.page.id : i.task.id));
    const n = items.length;
    ok(n >= 3, 'the empty search lists several results');

    key('k', { ctrlKey: true });
    eq(els.pal.hidden, false, 'Ctrl+K opens the palette');
    eq(sel(), 0, 'first result highlighted');
    key('ArrowDown');
    eq(sel(), 1, 'ArrowDown moves the highlight down');
    key('ArrowUp');
    eq(sel(), 0, 'ArrowUp moves it back up');
    key('ArrowUp');
    eq(sel(), n - 1, 'ArrowUp on the first result wraps to the last');
    key('ArrowDown');
    eq(sel(), 0, 'ArrowDown on the last result wraps to the first');
    for (let i = 0; i < n - 1; i++) key('ArrowDown');
    eq(sel(), n - 1, 'ArrowDown reaches the last result');
    eq(run(ctx, '__pal().sel'), n - 1, 'state matches the highlight');
    key('Escape');
    eq(els.pal.hidden, true, 'Esc closes the palette');
    same(opened, [], 'Esc opens nothing');

    key('k', { ctrlKey: true });
    eq(sel(), 0, 'reopening starts at the first result');
    key('ArrowDown');
    key('Enter');
    eq(els.pal.hidden, true, 'Enter closes the palette');
    same(opened.length + went.length, 1, 'Enter opens exactly one result');
    ok(opened.includes(items[1]) || went.includes(items[1]), 'Enter opens the highlighted result');

    key('/');
    eq(els.pal.hidden, false, 'slash opens the palette');
    key('k', { ctrlKey: true });
    eq(els.pal.hidden, true, 'Ctrl+K again closes it');

    key('k', { metaKey: true });
    els['pal-q'].value = 'zzzz-nothing';
    els.pal.listeners.input();
    match(els['pal-list'].innerHTML, /No task matches/, 'empty search shows the empty state');
    key('ArrowDown');
    key('ArrowUp');
    eq(run(ctx, '__pal().sel'), 0, 'arrows stay at 0 when there is nothing to pick');
    const before = opened.length + went.length;
    key('Enter');
    eq(opened.length + went.length, before, 'Enter with no result opens nothing');
    console.log('✔ Palette: Ctrl+K, ArrowDown/ArrowUp with wrapping, Enter opens, Esc closes, empty bounds');
  }

  // 8. Old links redirect, through the real hashchange handler.
  {
    const ctx = createStudio();
    loadModel(ctx, api);
    const els = {};
    const mk = () => ({ hidden: false, textContent: '', addEventListener() {}, setAttribute() {} });
    const listeners = {};
    const location = { hash: '' };
    const history = { replaceState: (a, b, u) => { location.hash = u; } };
    const noop = () => {};
    Object.assign(ctx, {
      $: (id) => (els[id] ||= mk()), location, history, setInterval: noop, fmt: {},
      window: { addEventListener: (t, f) => { listeners[t] = f; }, scrollTo: noop, history },
      paintChrome: noop, paintPage: noop, closeDetail: noop, openDetail: noop, repaintFor: noop,
      pageCtx: noop, fetchPipeline: noop, connectEvents: noop, api: noop, postJson: noop, toast: noop,
      PIPE_PATHS: {}, ALL_PARTS: [],
    });
    const order = JSON.parse(/Studio\.order = (\[.*?\]);/.exec(served)[1]);
    run(ctx, `Studio.order = ${JSON.stringify(order)};`);
    run(ctx, `${order.map((p) => `Studio.pages['${p.id}'] = {};`).join('')}`);
    run(ctx, `(function () { ${routerScript}\n })()`);
    ok(typeof listeners.hashchange === 'function', 'router listens for hashchange');
    ctx.Studio.state.view = 'tasks';
    const cases = [['#canvas', 'flow'], ['#pods', 'agents'], ['#overview', 'home'],
      ['#activity', 'transcripts']];
    for (const [hash, view] of cases) {
      location.hash = hash;
      listeners.hashchange();
      eq(ctx.Studio.state.view, view, `${hash} lands on ${view}`);
      eq(location.hash, `#${view}`, `${hash} rewrites the address to #${view}`);
      eq(els['crumb-view'], undefined, `${hash} touches no crumb`);
      ctx.Studio.state.view = 'tasks';
    }
    eq(ctx.Studio.wantRunList, undefined, '#activity sets no run-list flag');
    console.log('✔ Old links: #canvas to #flow, #pods to #agents, #overview to #home');
  }
}, { countSetup: true });

// The emoji check flags real emoji but allows the canvas glyphs.
{
  const flagged = ['\u{1F680}', '\u{2705}'];
  const allowed = ['\u{2713}', '\u{2714}', '\u{25CF}'];
  for (const ch of flagged) if (!emoji.test(ch)) throw new Error(`emoji should match U+${ch.codePointAt(0).toString(16)}`);
  for (const ch of allowed) if (emoji.test(ch)) throw new Error(`emoji should not match U+${ch.codePointAt(0).toString(16)}`);
}
