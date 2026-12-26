import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  acquireOrchestrator, releaseOrchestrator, queueOwnsLoop, requestStop, heartbeat, readQueueState,
} from '../dist/runner/orchestrator.js';

console.log('--- Starting Orchestrator Tests ---');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(root, 'bin', 'cli.js');
const dirs = [];

function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-orch-'));
  dirs.push(dir);
  fs.mkdirSync(path.join(dir, '.ai'));
  const task = { id: 't1', title: 't', description: '', assignedSubagent: 'backend', dependencies: [], targetFiles: [], status: 'pending', verificationCommand: '' };
  const plan = { version: '1.0.0', projectName: 'o', lastUpdated: new Date().toISOString(), overallStatus: 'in_progress', activeMilestoneId: 'm1', milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [task] }] };
  fs.writeFileSync(path.join(dir, '.ai', 'master_plan.json'), JSON.stringify(plan));
  return dir;
}
const start = (dir, env = {}) => spawnSync(process.execPath, [CLI, 'task', 'start', 't1'], {
  cwd: dir, encoding: 'utf8', timeout: 60_000,
  env: { ...process.env, CI: '', NATIV_AGENT_ID: 'a', NATIV_RUN_ID: '', ...env },
});

try {
  const dir = project();
  assert.equal(queueOwnsLoop(dir), false);
  const a = acquireOrchestrator(dir, 'cli');
  assert.ok(a.ok);
  assert.equal(queueOwnsLoop(dir), true);
  const b = acquireOrchestrator(dir, 'studio');
  assert.ok(!b.ok);
  assert.match(b.reason, /already running from the command line since/);
  heartbeat(dir, { state: 'running' });
  requestStop(dir, { stopNow: true });
  const s = readQueueState(dir);
  assert.ok(s.stopRequested && s.stopNow && s.state === 'running');

  // A live pid with an old heartbeat is never taken over.
  const old = Date.now() + 10 * 60_000;
  assert.ok(!acquireOrchestrator(dir, 'cli', {}, old).ok);

  // A dead pid with an old heartbeat is taken over and recorded.
  const dead = { ...s, pid: 2 ** 22 + 12345 };
  fs.writeFileSync(path.join(dir, '.nativ', 'queue.json'), JSON.stringify(dead));
  assert.equal(queueOwnsLoop(dir, old), false);
  const c = acquireOrchestrator(dir, 'studio', {}, old);
  assert.ok(c.ok);
  assert.equal(c.state.takeover.fromPid, dead.pid);
  assert.equal(readQueueState(dir).takeover.fromHost, 'cli');

  // Chat claim is refused while the queue runs; a runner child is allowed.
  const refused = start(dir);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /Stop it with nativ run stop/);
  const child = start(dir, { NATIV_RUN_ID: 'run-1' });
  assert.equal(child.status, 0, child.stderr);

  releaseOrchestrator(dir);
  assert.equal(readQueueState(dir).state, 'stopped');
  assert.equal(queueOwnsLoop(dir), false);
  assert.equal(start(dir).status, 0);
  console.log('Orchestrator tests passed');
} finally {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
}
