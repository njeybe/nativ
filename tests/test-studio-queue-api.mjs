import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

// Run with `npx tsx tests/test-studio-queue-api.mjs`. The queue holder is faked with a
// queue.json and queue.lock written by hand, so no runner starts.
import { startStudioServer } from '../src/server/studio-server.ts';
import { createStudioSession } from '../src/server/studio-session.ts';

setTimeout(() => {
  console.error('Studio queue suite exceeded 60s.');
  process.exit(1);
}, 60_000).unref();

process.env.GIT_CEILING_DIRECTORIES = fs.realpathSync(os.tmpdir());
process.env.NATIV_PROVIDER_CHILD = '1';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-queue-api-')));
fs.mkdirSync(path.join(dir, '.ai'), { recursive: true });
fs.mkdirSync(path.join(dir, '.nativ'), { recursive: true });
fs.writeFileSync(path.join(dir, '.ai', 'context.md'), '# Context\n');
fs.writeFileSync(path.join(dir, '.ai', 'master_plan.json'), JSON.stringify({
  version: '1.0.0', projectName: 'q', lastUpdated: '2026-09-01T00:00:00.000Z',
  overallStatus: 'in_progress', activeMilestoneId: 'm1',
  milestones: [{
    id: 'm1', name: 'One', status: 'in_progress',
    tasks: [{
      id: 'task-q', title: 'Q', description: 'd', assignedSubagent: 'backend', dependencies: [],
      targetFiles: ['src/q.ts'], status: 'pending',
      verificationCommand: 'node -e "process.exit(0)"', notes: '',
    }],
  }],
}, null, 2));

const stateFile = path.join(dir, '.nativ', 'queue.json');
const lockDir = path.join(dir, '.nativ', 'queue.lock');

function holderState(state) {
  const now = new Date().toISOString();
  return {
    v: 1, state, host: 'cli', pid: process.pid, startedAt: now, heartbeatAt: now,
    concurrency: 2, milestoneId: 'm1', branches: { m1: 'nativ/m1' },
    stopRequested: false, stopNow: false,
  };
}

function request(base, method, route, body, cookie) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const headers = payload ? { 'Content-Type': 'application/json' } : {};
    if (cookie) headers.Cookie = cookie;
    const req = http.request(base + route, { method, headers }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
    });
    req.on('error', reject);
    req.end(payload);
  });
}

function waitForEvent(base, name) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no ${name} event`)), 8000);
    const req = http.get(base + '/api/events', (res) => {
      let buf = '';
      res.on('data', (c) => {
        buf += c;
        const m = buf.match(new RegExp(`event: ${name}\\ndata: (.*)\\n`));
        if (!m) return;
        clearTimeout(timer);
        req.destroy();
        resolve(JSON.parse(m[1]));
      });
    });
    req.on('error', () => {});
    resolve.req = req;
  });
}

const human = createStudioSession();
const ownerCookie = human.cookie().split(';')[0];
const handle = await startStudioServer({ cwd: dir, port: 0, connections: {}, human });
const base = handle.url;

try {
  let r = await request(base, 'GET', '/api/pipeline/queue');
  assert.equal(r.status, 200);
  assert.equal(r.body.queue.running, false);
  assert.equal(r.body.queue.state, 'stopped');
  console.log('ok: idle queue status');

  r = await request(base, 'POST', '/api/pipeline/queue/stop', {});
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'HUMAN_KEY_REQUIRED');
  console.log('ok: stop without the owner key is HUMAN_KEY_REQUIRED');

  r = await request(base, 'POST', '/api/pipeline/queue/stop', {}, ownerCookie);
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'QUEUE_NOT_RUNNING');
  console.log('ok: stop when idle is QUEUE_NOT_RUNNING');

  r = await request(base, 'POST', '/api/pipeline/queue/start', { concurrency: 9 }, ownerCookie);
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'VALIDATION_ERROR');
  console.log('ok: start validates concurrency');

  const changed = waitForEvent(base, 'queue_change');
  await new Promise((resolve) => setTimeout(resolve, 300));
  fs.mkdirSync(lockDir);
  fs.writeFileSync(stateFile, JSON.stringify(holderState('running')));
  const event = await changed;
  assert.equal(event.state, 'running');
  assert.ok(event.at);
  console.log('ok: queue_change fires on queue.json change');

  r = await request(base, 'GET', '/api/pipeline/queue');
  assert.equal(r.body.queue.running, true);
  assert.equal(r.body.queue.host, 'cli');
  assert.equal(r.body.queue.branch, 'nativ/m1');
  assert.equal(r.body.queue.concurrency, 2);
  console.log('ok: running queue status');

  r = await request(base, 'POST', '/api/pipeline/queue/start', {}, ownerCookie);
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'QUEUE_RUNNING');

  r = await request(base, 'POST', '/api/pipeline/tasks/dispatch', { taskId: 'task-q' }, ownerCookie);
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'QUEUE_RUNNING');

  r = await request(base, 'POST', '/api/pipeline/tasks/action', { taskId: 'task-q', action: 'start' }, ownerCookie);
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'QUEUE_RUNNING');
  console.log('ok: start, dispatch and task start answer 409 while the queue runs');

  r = await request(base, 'POST', '/api/pipeline/queue/stop', { now: true }, ownerCookie);
  assert.equal(r.status, 200);
  assert.ok(r.body.message);
  const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.equal(saved.stopRequested, true);
  assert.equal(saved.stopNow, true);
  console.log('ok: stop writes the stop request');

  fs.writeFileSync(stateFile, JSON.stringify(holderState('stopped')));
  r = await request(base, 'POST', '/api/pipeline/tasks/dispatch', { taskId: 'nope-id' }, ownerCookie);
  assert.notEqual(r.status, 409);
  console.log('ok: a stopped queue no longer blocks dispatch');

  const planBefore = fs.readFileSync(path.join(dir, '.ai', 'master_plan.json'));
  for (const [route, body] of [
    ['/api/pipeline/tasks/dispatch', { taskId: 'task-q' }],
    ['/api/pipeline/tasks/action', { taskId: 'task-q', action: 'start' }],
  ]) {
    r = await request(base, 'POST', route, body);
    assert.equal(r.status, 403, route);
    assert.equal(r.body.code, 'HUMAN_KEY_REQUIRED', route);
  }
  assert.deepEqual(fs.readFileSync(path.join(dir, '.ai', 'master_plan.json')), planBefore);
  console.log('ok: dispatch and task action without the owner key are HUMAN_KEY_REQUIRED');

  const stopFile = path.join(dir, '.nativ', 'stop.json');
  r = await request(base, 'POST', '/api/pipeline/stop', { taskId: 'task-q' });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'HUMAN_KEY_REQUIRED');
  assert.ok(!fs.existsSync(stopFile), 'a refused stop leaves no stop flag');
  r = await request(base, 'POST', '/api/pipeline/stop', { taskId: 'task-q' }, ownerCookie);
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.active, r.body.taskId], [true, 'task-q']);
  assert.ok(fs.existsSync(path.join(dir, '.nativ', 'stop.json')));
  r = await request(base, 'POST', '/api/pipeline/stop', { clear: true }, ownerCookie);
  assert.deepEqual([r.body.active, r.body.taskId], [false, null]);
  r = await request(base, 'POST', '/api/pipeline/stop', { clear: 'yes' }, ownerCookie);
  assert.equal(r.status, 400);
  console.log('ok: stop flag set, cleared and validated');
} finally {
  await handle.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('Studio queue API suite passed');
process.exit(0);
