import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  defaultQueueDeps, detachArgs, loadQueueConfig, queueStatus, runQueueStart, runQueueStatus, runQueueStop,
} from '../dist/commands/queue.js';
import { acquireOrchestrator, readQueueState, releaseOrchestrator } from '../dist/runner/orchestrator.js';

console.log('--- Starting Queue Command Tests ---');

const here = path.dirname(fileURLToPath(import.meta.url));
const dirs = [];

function project(config, tasks = []) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-queue-cmd-')));
  dirs.push(dir);
  fs.mkdirSync(path.join(dir, '.ai'));
  fs.mkdirSync(path.join(dir, '.nativ'));
  if (config) fs.writeFileSync(path.join(dir, '.nativ', 'config.json'), JSON.stringify(config));
  const plan = {
    version: '1.0.0', projectName: 'q', lastUpdated: new Date().toISOString(),
    overallStatus: 'in_progress', activeMilestoneId: 'm1',
    milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks }],
  };
  fs.writeFileSync(path.join(dir, '.ai', 'master_plan.json'), JSON.stringify(plan));
  return dir;
}

/** Runs fn with console output captured. */
async function capture(fn) {
  const lines = [];
  const log = console.log;
  const err = console.error;
  console.log = (...a) => lines.push(a.join(' '));
  console.error = (...a) => lines.push(a.join(' '));
  try {
    await fn();
  } finally {
    console.log = log;
    console.error = err;
  }
  return lines.join('\n');
}

try {
  // Config defaults and loud failures naming the key
  {
    const dir = project();
    const c = loadQueueConfig(dir);
    assert.equal(c.concurrency, 2);
    assert.equal(c.branchPrefix, 'nativ/');
    assert.equal(c.maxFixRounds, 1);
    assert.equal(loadQueueConfig(dir, { concurrency: '3' }).concurrency, 3);
    assert.throws(() => loadQueueConfig(dir, { concurrency: 9 }), /--concurrency/);
    assert.throws(() => loadQueueConfig(dir, { engine: 'gpu' }), /--engine/);
    const cases = [
      [{ concurrency: 9 }, /queue\.concurrency/],
      [{ maxFixRounds: -1 }, /queue\.maxFixRounds/],
      [{ branchPrefix: '' }, /queue\.branchPrefix/],
      [{ docFiles: 'README.md' }, /queue\.docFiles/],
      [{ pauseBetweenMilestones: 'yes' }, /queue\.pauseBetweenMilestones/],
    ];
    for (const [queue, message] of cases) {
      assert.throws(() => loadQueueConfig(project({ queue })), message);
    }
    console.log('✔ queue config defaults and out-of-range keys');
  }

  // Start refuses while another process holds the queue, and prints the holder
  {
    const dir = project();
    assert.equal(acquireOrchestrator(dir, 'studio').ok, true);
    process.exitCode = 0;
    const out = await capture(() => runQueueStart(dir, {}));
    assert.match(out, /already running from the Studio/);
    assert.equal(process.exitCode, 1);
    process.exitCode = 0;
    const detached = await capture(() => runQueueStart(dir, { detach: true }));
    assert.match(detached, /already running/);
    process.exitCode = 0;
    releaseOrchestrator(dir);
    console.log('✔ start refuses a held queue');
  }

  // Bad config fails start before the lock is taken
  {
    const dir = project({ queue: { concurrency: 9 } });
    const out = await capture(() => runQueueStart(dir, {}));
    assert.match(out, /queue\.concurrency/);
    assert.equal(readQueueState(dir), null);
    process.exitCode = 0;
    console.log('✔ bad config fails start naming the key');
  }

  // Status and stop work through queue.json
  {
    const dir = project();
    assert.match(await capture(() => runQueueStatus(dir)), /The queue is not running\./);
    assert.deepEqual(JSON.parse(await capture(() => runQueueStatus(dir, { json: true }))), { running: false });
    assert.match(await capture(() => runQueueStop(dir)), /not running/);
    acquireOrchestrator(dir, 'cli', { concurrency: 2 });
    assert.equal(queueStatus(dir).running, true);
    const text = await capture(() => runQueueStatus(dir));
    assert.match(text, /The queue is starting \(cli/);
    const json = JSON.parse(await capture(() => runQueueStatus(dir, { json: true })));
    assert.equal(json.running, true);
    assert.match(await capture(() => runQueueStop(dir)), /exits once the active runs finish/);
    assert.equal(readQueueState(dir).stopRequested, true);
    assert.equal(readQueueState(dir).stopNow, false);
    assert.match(await capture(() => runQueueStop(dir, { now: true })), /aborted/);
    assert.equal(readQueueState(dir).stopNow, true);
    releaseOrchestrator(dir);
    assert.match(await capture(() => runQueueStatus(dir)), /not running/);
    console.log('✔ status and stop across queue.json');
  }

  // The queue's own claim passes the orchestrator lock through NATIV_RUN_ID
  {
    const task = {
      id: 't1', title: 't1', description: '', assignedSubagent: 'backend', dependencies: [],
      targetFiles: ['a.ts'], status: 'pending', verificationCommand: '',
    };
    const dir = project(null, [task]);
    acquireOrchestrator(dir, 'cli', { concurrency: 1 });
    const deps = defaultQueueDeps(dir, loadQueueConfig(dir), {});
    assert.equal(deps.milestone().tasks[0].id, 't1');
    const before = process.env.NATIV_RUN_ID;
    await capture(() => deps.claim('t1', 'run:q1'));
    assert.equal(process.env.NATIV_RUN_ID, before, 'the env var is restored');
    assert.equal(deps.milestone().tasks[0].status, 'in_progress');
    await deps.reclaim('t1');
    assert.equal(deps.milestone().tasks[0].status, 'pending');
    releaseOrchestrator(dir);
    console.log('✔ claim and reclaim under the orchestrator lock');
  }

  // The queue's supervisor owns resume timing; status keeps the plain one
  {
    const src = fs.readFileSync(path.join(here, '..', 'src', 'commands', 'queue.ts'), 'utf8');
    assert.equal(src.match(/queueOwnsResume: true/g).length, 1);
    const actions = fs.readFileSync(path.join(here, '..', 'src', 'runner', 'queue-actions.ts'), 'utf8');
    assert.ok(actions.includes('new AgentSupervisor({ cwd: root }).listRuns'));
    console.log('✔ queue supervisor sets queueOwnsResume, status does not');
  }

  // Detached start runs `nativ run` with the same options
  {
    assert.deepEqual(detachArgs('/bin/nativ.js', {}), ['/bin/nativ.js', 'run']);
    assert.deepEqual(
      detachArgs('/bin/nativ.js', { concurrency: 3, engine: 'cli' }),
      ['/bin/nativ.js', 'run', '--concurrency', '3', '--engine', 'cli'],
    );
    console.log('✔ detached start runs nativ run with its options');
  }

  // MCP: status and stop, no start
  {
    const mcpDir = path.join(here, '..', 'src', 'mcp');
    const files = fs.readdirSync(mcpDir).filter((f) => f === 'server.ts' || /^tools-.*\.ts$/.test(f));
    const src = files.map((f) => fs.readFileSync(path.join(mcpDir, f), 'utf8')).join('\n');
    assert.match(src, /'queue_status'/);
    assert.match(src, /'queue_stop'/);
    assert.doesNotMatch(src, /'queue_start'/);
    console.log('✔ MCP has queue status and stop but no start');
  }
} finally {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
}

console.log('--- Queue Command Tests passed ---');
