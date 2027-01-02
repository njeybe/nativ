// PR evidence pack: task selection, recorded changes, scope, branch diff, gate, findings, drift and cost.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { addVerdict, buildEvidence, renderEvidenceMarkdown } from '../dist/modules/app/index.js';
import { runTaskStart, runTaskComplete } from '../dist/commands/task.js';
import { addMerge, mergesPath } from '../dist/modules/gate/index.js';
import { appendEvent, readEvents } from '../dist/modules/insights/index.js';
import { resolveState, statePath } from '../dist/modules/state/index.js';

console.log('--- Evidence pack ---');

const dirs = [];
const task = (id, extra = {}) => ({
  id, title: `Title ${id}`, description: '', assignedSubagent: 'backend', dependencies: [],
  targetFiles: [], status: 'pending', verificationCommand: 'node -e 0', ...extra,
});

function write(dir, rel, text) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
}

const sh = (dir, cmd) => execSync(cmd, { cwd: dir, stdio: 'pipe' }).toString();

function project(milestones, { contract, telemetry, escalations } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-evidence-'));
  dirs.push(dir);
  const plan = {
    version: '1.0.0', projectName: 'ev', lastUpdated: new Date().toISOString(),
    overallStatus: 'in_progress', activeMilestoneId: milestones[0].id, milestones,
  };
  write(dir, '.ai/master_plan.json', JSON.stringify(plan, null, 2));
  if (contract) write(dir, '.ai/api_contracts.json', JSON.stringify(contract));
  if (telemetry) write(dir, '.ai/telemetry.json', JSON.stringify(telemetry));
  if (escalations) write(dir, '.ai/escalation.json', JSON.stringify({ version: '1.0.0', escalations }));
  write(dir, 'src/a.ts', 'export const a = 1;\n');
  sh(dir, 'git init -q -b main && git config user.email t@t && git config user.name t');
  sh(dir, 'git add -A && git commit -qm init');
  return dir;
}

async function quiet(fn) {
  const logs = [console.log, console.error];
  console.log = () => {};
  console.error = () => {};
  try {
    return await fn();
  } finally {
    [console.log, console.error] = logs;
  }
}

function event(dir, taskId, kind, data) {
  appendEvent(dir, {
    v: 1, at: new Date().toISOString(), src: 'cli', lane: { id: 'cli:test' },
    task: { id: taskId, via: 'command' }, kind, data,
  });
}

const AT = '2026-12-01T10:00:00.000Z';
const TARGET = sha('7a17');

// A full-length commit id that starts with the given hex digits.
function sha(prefix) {
  return prefix.padEnd(40, '0');
}

// A merge record as the merge writes it; the fields given replace these defaults.
function recordMerge(dir, taskId, fields) {
  addMerge(dir, {
    at: AT, taskId, branch: `agent/task-${taskId}`, base: sha('ba5e'), target: TARGET, commit: sha('c0ffee'),
    outcome: 'merged', command: 'node -e 0', ...fields,
  });
}

// One task's part of the Markdown: from its heading to the next task's heading, or to the end of the details.
function sectionOf(md, id) {
  const start = md.indexOf(`### ${id}:`);
  const next = md.indexOf('\n### ', start + 1);
  return md.slice(start, next === -1 ? md.indexOf('</details>') : next);
}

const savedAgent = process.env.NATIV_AGENT_ID;
process.env.NATIV_AGENT_ID = 'agent-ev';

try {
  // Selection: unknown ids, archived ids, milestones expand and skip dropped tasks
  {
    const dir = project([
      { id: 'm1', name: 'One', status: 'in_progress', tasks: [task('t1'), task('t2', { status: 'dropped' })] },
      { id: 'm0', name: 'Old', status: 'completed', tasks: [], archived: { taskIds: ['t0'], file: 'x.json' } },
    ]);
    let res = await buildEvidence({ dir, ids: [] });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'no_ids');
    res = await buildEvidence({ dir, ids: ['nope'] });
    assert.equal(res.code, 'not_found');
    res = await buildEvidence({ dir, ids: ['t0'] });
    assert.equal(res.code, 'archived');
    res = await buildEvidence({ dir, ids: ['m0'] });
    assert.equal(res.code, 'archived');
    res = await buildEvidence({ dir, ids: ['m1', 't1'] });
    assert.equal(res.ok, true);
    assert.deepEqual(res.pack.tasks.map((t) => t.id), ['t1'], 'milestone expands, dropped and duplicate ids skipped');
    assert.equal(res.pack.version, 2);
    assert.match(res.pack.head, /^[0-9a-f]{40}$/);
    console.log('  ✔ ids, milestones, archived and dropped tasks are handled');
  }

  // Completion records the changed files; the pack reads them after the start commit is cleared
  {
    const dir = project([{
      id: 'm1', name: 'One', status: 'in_progress',
      tasks: [task('t1', { targetFiles: ['src/b.ts'], acceptanceCriteria: ['b exports 2'] })],
    }]);
    // Warn mode lets the out-of-scope edit complete so the pack can report it; written before
    // start so the start snapshot keeps it out of the task's changes
    const config = statePath(resolveState(dir), 'config');
    fs.mkdirSync(path.dirname(config), { recursive: true });
    fs.writeFileSync(config, JSON.stringify({ enforcement: 'warn' }));
    await quiet(() => runTaskStart('t1', dir));
    write(dir, 'src/b.ts', 'export const b = 2;\n');
    write(dir, 'src/a.ts', 'export const a = 3;\n');
    process.exitCode = undefined;
    await quiet(() => runTaskComplete('t1', dir));
    assert.notEqual(process.exitCode, 1, 'the task completes');
    const done = readEvents(dir).events.find((e) => e.kind === 'task' && e.data.action === 'complete');
    assert.deepEqual(done.data.changes.files, ['src/a.ts', 'src/b.ts']);
    assert.equal(done.data.changes.scope, 'main');

    fs.rmSync(config);
    sh(dir, 'git add -A && git commit -qm work');
    write(dir, 'later.txt', 'not this task\n');
    sh(dir, 'git add -A && git commit -qm later');

    const res = await buildEvidence({ dir, ids: ['t1'] });
    const t = res.pack.tasks[0];
    assert.equal(t.scope.source, 'recorded');
    assert.deepEqual(t.scope.changed, ['src/a.ts', 'src/b.ts'], 'later commits are not this task\'s changes');
    assert.deepEqual(t.scope.outside, ['src/a.ts']);
    assert.equal(t.gate.runs, 1);
    assert.equal(t.gate.last.pass, true);
    assert.deepEqual(t.acceptanceCriteria, ['b exports 2']);

    const md = renderEvidenceMarkdown(res.pack);
    assert.match(md, /^<!-- nativ-evidence v2 /);
    assert.match(md, /\| t1: Title t1 \| completed \| ✅ passed \(1 run\) \| ⚠️ 1 outside \|/);
    assert.match(md, /1 outside the target files: `src\/a\.ts`/);
    assert.match(md, /- b exports 2/);
    assert.match(md, /\| not run \|/);
    assert.match(md, /\*\*Verifier\*\*: no verdict recorded\./);
    console.log('  ✔ completion records changed files and the pack reports out-of-scope ones');

    const branch = await buildEvidence({ dir, ids: ['t1'], base: 'main~2' });
    assert.deepEqual(branch.pack.branch.changed, ['later.txt', 'src/a.ts', 'src/b.ts']);
    assert.deepEqual(branch.pack.branch.outside, ['later.txt', 'src/a.ts']);
    assert.match(renderEvidenceMarkdown(branch.pack), /2 that no listed task targets: `later\.txt`, `src\/a\.ts`/);
    const bad = await buildEvidence({ dir, ids: ['t1'], base: 'no-such-ref' });
    assert.equal(bad.code, 'bad_base');
    console.log('  ✔ --base lists branch files no task targets and refuses an unknown ref');
  }

  // Gate history, overrides, findings, escalations, guard events and cost
  {
    const dir = project([{
      id: 'm1', name: 'One', status: 'in_progress',
      tasks: [task('t1', {
        status: 'completed', targetFiles: ['src/a.ts'],
        overrides: [{ action: 'complete --no-verify', at: '2026-12-01T00:00:00.000Z', by: 'owner' }],
      })],
    }], {
      telemetry: {
        version: '1.0.0', projectName: 'ev', lastUpdated: '', modelTierDefault: null, summary: {},
        tasks: [{
          taskId: 't1', title: 't1', assignedSubagent: 'backend', startedAt: '', durationMs: 0, status: 'completed',
          actualUsage: {
            model: 'claude-x', turns: 3, inputTokens: 100, outputTokens: 50, cacheCreationTokens: 0,
            cacheReadTokens: 850, thinkingTokens: 0, costUsd: 0.42,
          },
        }],
        violations: [
          { at: '', rule: 'out_of_scope', mode: 'block', tool: 'Edit', path: 'x.ts', taskIds: ['t1'] },
          { at: '', rule: 'out_of_scope', mode: 'block', tool: 'Edit', path: 'y.ts', taskIds: ['t1'] },
          { at: '', rule: 'secret_path', mode: 'block', tool: 'Read', path: '.env', taskIds: ['t9'] },
        ],
      },
      escalations: [{
        id: 'esc-01', taskId: 't1', type: 'contract_gap', reportedBy: 'backend', timestamp: '',
        summary: 'Missing field', affectedContracts: [], status: 'resolved',
      }],
    });
    event(dir, 't1', 'verify', { pass: false, durationMs: 1200, failedPhase: 'test' });
    event(dir, 't1', 'verify', { pass: true, durationMs: 900 });
    event(dir, 't1', 'finding', { id: 'f-1', kind: 'contract', severity: 'high', path: 'src/a.ts' });
    event(dir, 't1', 'finding', { id: 'f-2', kind: 'style', severity: 'low' });
    event(dir, 't2', 'finding', { id: 'f-3', kind: 'defect', severity: 'high' });

    const res = await buildEvidence({ dir, ids: ['t1'] });
    const t = res.pack.tasks[0];
    assert.deepEqual({ runs: t.gate.runs, failed: t.gate.failed, pass: t.gate.last.pass }, { runs: 2, failed: 1, pass: true });
    assert.deepEqual(t.findings.map((f) => f.id), ['f-1', 'f-2'], 'only this task\'s findings');
    assert.deepEqual(t.guardEvents, [{ rule: 'out_of_scope', mode: 'block', count: 2, paths: ['x.ts', 'y.ts'] }]);
    assert.equal(t.escalations[0].id, 'esc-01');
    assert.equal(t.cost.actualUsd, 0.42);
    assert.equal(t.cost.tokens, 1000);
    assert.equal(t.cost.tokensEstimated, false);
    assert.equal(t.scope.source, 'none');
    assert.match(t.scope.note, /pass --base/);

    const md = renderEvidenceMarkdown(res.pack);
    assert.match(md, /⚠️ skipped \(--no-verify\)/, 'a skipped gate is never shown as passed');
    assert.match(md, /Override: `complete --no-verify` at 2026-12-01T00:00:00\.000Z by owner/);
    assert.match(md, /1 high, 1 low/);
    assert.match(md, /out_of_scope blocked ×2/);
    assert.match(md, /esc-01 \(contract_gap, resolved\): Missing field/);
    assert.match(md, /Reported spend across 1 task: \$0\.42/);
    assert.match(md, /\$0\.42 reported by the API, 1,000 tokens \(claude-x\)/);
    console.log('  ✔ gate history, overrides, findings, escalations, guard events and cost');
  }

  // Verdicts: passed, failed with findings, and stale after the task completes again
  {
    const dir = project([{
      id: 'm1', name: 'One', status: 'in_progress',
      tasks: [task('t1', { status: 'completed' }), task('t2', { status: 'completed' })],
    }]);
    event(dir, 't1', 'task', { action: 'complete' });
    assert.equal(addVerdict({ dir, taskId: 't1', result: 'pass' }).ok, true);
    event(dir, 't2', 'task', { action: 'complete' });
    event(dir, 't2', 'finding', { id: 'f-9', kind: 'defect', severity: 'medium' });
    assert.equal(addVerdict({ dir, taskId: 't2', result: 'fail' }).ok, true);

    let res = await buildEvidence({ dir, ids: ['m1'] });
    const [t1, t2] = res.pack.tasks;
    assert.equal(t1.verdict.result, 'pass');
    assert.equal(t1.verdict.stale, false);
    assert.deepEqual(t2.verdict.findings, { high: 0, medium: 1, low: 0 });
    let md = renderEvidenceMarkdown(res.pack);
    assert.match(md, /\| t1: Title t1 \| completed \| [^|]+ \| [^|]+ \| [^|]+ \| ✅ passed \|/);
    assert.match(md, /❌ failed · 1 medium/);
    assert.match(md, /\*\*Verifier\*\*: failed at .+ with 0 high, 1 medium, 0 low filed in that round\./);

    await new Promise((r) => setTimeout(r, 5));
    event(dir, 't1', 'task', { action: 'complete' });
    res = await buildEvidence({ dir, ids: ['t1'] });
    assert.equal(res.pack.tasks[0].verdict.stale, true);
    md = renderEvidenceMarkdown(res.pack);
    assert.match(md, /⚠️ stale \(pass before the last completion\)/);
    assert.match(md, /does not cover the latest work/);
    console.log('  ✔ verdicts show as passed, failed with findings, or stale');
  }

  // Contract drift in the task's changed files
  {
    const dir = project([{
      id: 'm1', name: 'One', status: 'in_progress',
      tasks: [task('t1', { targetFiles: ['src/server.ts'] })],
    }], {
      contract: { endpoints: [{ method: 'GET', path: '/health' }] },
    });
    await quiet(() => runTaskStart('t1', dir));
    write(dir, 'src/server.ts', [
      "import express from 'express';",
      'const app = express();',
      "app.get('/health', (req, res) => res.send('ok'));",
      "app.post('/secret-admin', (req, res) => res.send('x'));",
    ].join('\n'));
    const res = await buildEvidence({ dir, ids: ['t1'] });
    const t = res.pack.tasks[0];
    assert.equal(t.scope.source, 'main', 'an in-progress task reads live git');
    assert.equal(t.drift.checked, true);
    assert.equal(t.drift.issues.length, 1);
    assert.equal(t.drift.issues[0].kind, 'undocumented-route');
    assert.match(renderEvidenceMarkdown(res.pack), /\*\*Contract drift\*\*: 1 issue\./);
    console.log('  ✔ contract drift is checked in the changed files');
  }

  // A FastAPI backend is not read: a clean task says "not checked", never "none"
  {
    const dir = project([{
      id: 'm1', name: 'One', status: 'in_progress',
      tasks: [task('t1', { targetFiles: ['app/main.py'] })],
    }], {
      contract: { endpoints: [{ method: 'GET', path: '/health' }] },
    });
    await quiet(() => runTaskStart('t1', dir));
    write(dir, 'requirements.txt', 'fastapi\n');
    write(dir, 'app/main.py', 'from fastapi import FastAPI\napp = FastAPI()\n');
    const res = await buildEvidence({ dir, ids: ['t1'] });
    const t = res.pack.tasks[0];
    assert.equal(t.drift.checked, true);
    assert.deepEqual(t.drift.issues, []);
    assert.deepEqual(t.drift.notChecked, ['Python']);
    const md = renderEvidenceMarkdown(res.pack);
    assert.match(md, /not checked \|/);
    assert.match(md, /\*\*Contract drift\*\*: API not checked for Python\./);
    assert.doesNotMatch(md, /none in the changed files/);
    console.log('  ✔ a FastAPI backend shows drift as not checked, never none');
  }

  // The combined check: the newest merge that ran one names its commit and result, in JSON and Markdown
  {
    const dir = project([{
      id: 'm1', name: 'One', status: 'in_progress',
      tasks: ['t1', 't2', 't3', 't4', 't5', 't6'].map((id) => task(id, { status: 'completed' })),
    }]);
    const PASSED = sha('1f2e3d4c5b6a');
    const CLASHED = sha('abcdef012345');
    const FIVE = sha('5e5e5e5e5e5e');
    const passChecks = [{ command: 'npm test', ok: true }, { command: 'node tests/x.mjs', taskId: 't2', ok: true }];
    const clashChecks = [{ command: 'npm test', ok: true }, { command: 'node tests/y.mjs', taskId: 't2', ok: false }];
    // t1 clashed first, then merged with a passing combined check: the newer record is shown
    recordMerge(dir, 't1', { outcome: 'clash', clash: 't3', commit: CLASHED, checks: clashChecks });
    recordMerge(dir, 't1', { commit: PASSED, checks: passChecks });
    // t2 clashed with t3 on one of its checks
    recordMerge(dir, 't2', { outcome: 'clash', clash: 't3', commit: CLASHED, checks: clashChecks });
    // t3 was merged without a combined check
    recordMerge(dir, 't3', {});
    // t4 has no merge record at all
    // t5 ran one check; a later merge ran none, so the line says so and the checked one still counts
    recordMerge(dir, 't5', { commit: FIVE, checks: [{ command: 'npm test', ok: true }] });
    recordMerge(dir, 't5', {});
    // t6 clashed, then a forced merge ran without any check
    recordMerge(dir, 't6', { outcome: 'clash', clash: 't3', commit: CLASHED, checks: clashChecks });
    recordMerge(dir, 't6', {});

    const res = await buildEvidence({ dir, ids: ['m1'] });
    const byId = Object.fromEntries(res.pack.tasks.map((t) => [t.id, t]));
    assert.deepEqual(byId.t1.combined, {
      commit: PASSED, target: TARGET, at: AT, outcome: 'merged', checks: passChecks,
    });
    assert.deepEqual(byId.t2.combined, {
      commit: CLASHED, target: TARGET, at: AT, outcome: 'clash', checks: clashChecks, clash: 't3',
    });
    assert.equal(byId.t5.combined.commit, FIVE);
    assert.equal(byId.t5.combined.laterUnchecked, true, 'a later merge without checks is flagged');
    assert.deepEqual(byId.t6.combined, {
      commit: CLASHED, target: TARGET, at: AT, outcome: 'clash', checks: clashChecks, clash: 't3',
      laterUnchecked: true,
    });
    assert.equal(Object.hasOwn(byId.t1.combined, 'laterUnchecked'), false, 'nothing merged after the check');
    assert.equal(Object.hasOwn(byId.t2.combined, 'laterUnchecked'), false, 'nothing merged after the check');
    assert.equal(Object.hasOwn(byId.t3, 'combined'), false, 'a merge without checks has no combined check');
    assert.equal(Object.hasOwn(byId.t4, 'combined'), false, 'a task with no merge has no combined check');

    const md = renderEvidenceMarkdown(res.pack);
    const gate = '**Gate**: `node -e 0`. No gate run recorded.';
    const passed = '**Combined check**: passed on `1f2e3d4c5b6a` with the work merged before it: 2 checks.';
    const clashed = '**Combined check**: failed on `abcdef012345`: `node tests/y.mjs`. It clashes with t3.';
    const five = '**Combined check**: passed on `5e5e5e5e5e5e` with the work merged before it: 1 check.';
    const later = 'A later merge ran without this check.';
    assert.ok(sectionOf(md, 't1').includes(`${gate}\n${passed}\n`), 'the combined check follows the gate line');
    assert.ok(sectionOf(md, 't2').includes(`${clashed}\n`));
    assert.ok(sectionOf(md, 't5').includes(`${five} ${later}\n`));
    assert.ok(sectionOf(md, 't6').includes(`${clashed} ${later}\n`));
    assert.doesNotMatch(sectionOf(md, 't1'), /later merge/);
    assert.doesNotMatch(sectionOf(md, 't2'), /later merge/);
    assert.doesNotMatch(sectionOf(md, 't3'), /Combined check/);
    assert.doesNotMatch(sectionOf(md, 't4'), /Combined check/);
    console.log('  ✔ the combined check shows its result and flags a later merge without checks');
  }

  // An unreadable merge record file stops the pack with an error that names the file
  {
    const dir = project([{ id: 'm1', name: 'One', status: 'in_progress', tasks: [task('t1')] }]);
    const file = mergesPath(dir);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{"v": 1, "merges": [');
    const res = await buildEvidence({ dir, ids: ['t1'] });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'bad_merges');
    assert.ok(res.reason.startsWith(file), res.reason);
    console.log('  ✔ an unreadable merge record file stops the pack and names the file');
  }

  // Redaction: secrets in plan text never reach the Markdown
  {
    const secret = 'sk-ant-api03-' + 'A'.repeat(40);
    const dir = project([{
      id: 'm1', name: 'One', status: 'in_progress',
      tasks: [task('t1', { acceptanceCriteria: [`works with ${secret}`] })],
    }]);
    const res = await buildEvidence({ dir, ids: ['t1'] });
    assert.ok(!renderEvidenceMarkdown(res.pack).includes(secret));
    console.log('  ✔ the Markdown is redacted');
  }
} finally {
  if (savedAgent === undefined) delete process.env.NATIV_AGENT_ID;
  else process.env.NATIV_AGENT_ID = savedAgent;
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
}

console.log('--- Evidence pack tests passed ---');
