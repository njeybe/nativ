// nextTask reads style, escalations and routing from the project root when state is external.
// Run with: node --import tsx tests/test-task-next-root.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { initProject } from '../src/tools/init.js';
import { nextTask } from '../src/app/index.ts';
import { buildStyleSlice } from '../src/core/style/style-slice.ts';
import { taskEscalationHistory } from '../src/modules/governance/escalation-store.ts';
import { readEvents } from '../src/core/activity/event-log.ts';
import { resolveState, statePath } from '../src/modules/state/state-paths.ts';
import { runTaskNext } from '../src/commands/task/task-query.ts';
import { NO_ECOSYSTEM_CHECK } from '../src/scanner/detectors/ecosystem-detector.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-next-root-'));
process.env.NATIV_HOME = path.join(tmp, 'home');
delete process.env.NATIV_AGENT_ID;

const root = path.join(tmp, 'repo');
fs.mkdirSync(root);
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
git('init', '-q');
git('config', 'user.email', 't@example.com');
git('config', 'user.name', 't');
fs.writeFileSync(path.join(root, 'README.md'), '# demo\n');
git('add', '.');
git('commit', '-q', '-m', 'first');
assert.equal(initProject(root, {}).failed, false);

const location = resolveState(root);
assert.equal(location.mode, 'external');
const task = {
  id: 't1', title: 't1', description: '', assignedSubagent: 'backend', dependencies: [],
  targetFiles: [], status: 'pending', verificationCommand: '', verificationKind: 'unit', notes: '',
};
const plan = {
  version: '1.0.0', projectName: 'r', lastUpdated: 'x', overallStatus: 'in_progress',
  activeMilestoneId: 'm1',
  milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [task] }],
};
fs.writeFileSync(statePath(location, 'plan'), JSON.stringify(plan));
const style = {
  version: 1, project: {}, folders: {}, patterns: [],
  decisions: [{ rule: 'raw-sql', status: 'nativ', evidence: { count: 1, files: [] } }],
};
fs.writeFileSync(statePath(location, 'codeStyle'), JSON.stringify(style));
const escalation = {
  id: 'esc-01', taskId: 't1', type: 'schema_flaw', status: 'resolved', summary: 'was unclear',
  resolutionNotes: 'settled', resolvedAt: '2026-01-01T00:00:00Z',
};
const escalations = { version: '1.0.0', projectName: 'r', lastUpdated: 'x', escalations: [escalation] };
fs.writeFileSync(statePath(location, 'escalations'), JSON.stringify(escalations));

const parts = {
  roleGuide: () => '', contractSlice: () => '', specSlices: () => ({ slices: [], warnings: [] }),
  style: (r, t) => buildStyleSlice(r, t),
  priorEscalations: (r, id) => taskEscalationHistory(r, id),
  model: async () => 'big',
  brief: async () => ({ worktree: null, rules: [] }),
};
const attempts = () => [
  ...Array.from({ length: 10 }, () => ({ role: 'backend', model: 'big', kind: 'unit', firstTry: true, costUsd: 2 })),
  ...Array.from({ length: 10 }, () => ({
    role: 'backend', model: 'small', kind: 'unit', firstTry: true, costUsd: 0.5,
  })),
];
const catalog = async () => ({
  models: ['big', 'small'].map((id) => ({ id, label: id, efforts: null, tier: 1 })), locked: false,
});

const written = [];
const originalLog = console.log;
const originalWrite = process.stdout.write;
console.log = (...args) => written.push(args.join(' '));
process.stdout.write = (chunk) => { written.push(String(chunk)); return true; };
let next;
try {
  next = await nextTask({ root, json: true, routing: { attempts, catalog } }, parts);
} finally {
  console.log = originalLog;
  process.stdout.write = originalWrite;
}

assert.equal(next.ok && next.state, 'ready');
assert.deepEqual(written, [], 'nothing on stdout');
assert.ok(next.style.text.length > 0, 'style slice is not empty');
assert.equal(next.priorEscalations.length, 1);
assert.equal(next.priorEscalations[0].id, 'esc-01');
const shadows = readEvents(root).events
  .filter((e) => e.kind === 'task' && e.data.action === 'routing_shadow');
assert.equal(shadows.length, 1);

// task next flags a starter check in its JSON and text, and says nothing once a real check is set
async function nextOutput(json, verificationCommand) {
  const starter = { ...task, id: 'p1', title: 'Starter', verificationCommand };
  const milestones = [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [starter] }];
  fs.writeFileSync(statePath(location, 'plan'), JSON.stringify({ ...plan, milestones }));
  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => lines.push(args.join(' '));
  try {
    await runTaskNext(root, { json, task: 'p1' });
  } finally {
    console.log = originalLog;
  }
  return lines.join('\n').replace(/\u001b\[[0-9;]*m/g, '');
}
const warnText = /No real check found/;
const starterJson = JSON.parse(await nextOutput(true, NO_ECOSYSTEM_CHECK));
assert.match(starterJson.checkWarning, warnText);
assert.match(await nextOutput(false, NO_ECOSYSTEM_CHECK), warnText);
const realJson = JSON.parse(await nextOutput(true, 'npm test'));
assert.equal(realJson.checkWarning, undefined);
assert.doesNotMatch(await nextOutput(false, 'npm test'), warnText);
console.log('task next root: ok');
