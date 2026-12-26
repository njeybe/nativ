// Worktree actions need the owner session; attention and settings writes publish SSE events.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { startStudioServer } from '../dist/server/studio-server.js';
import { STUDIO_KEY_COOKIE, createStudioSession } from '../dist/server/studio-session.js';
import { handleWorktreeAction } from '../dist/server/routes/worktree-routes.js';
import { raiseCard } from '../dist/core/attention.js';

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

function request(baseUrl, method, pathname, { body, cookie } = {}) {
  const url = new URL(pathname, baseUrl);
  const data = body === undefined ? null : JSON.stringify(body);
  const headers = {};
  if (data) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (text += c));
      res.on('end', () => resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null }));
    });
    req.on('error', reject);
    req.end(data ?? undefined);
  });
}

// Opens /api/events and resolves once the stream is connected.
function openEvents(baseUrl) {
  const url = new URL('/api/events', baseUrl);
  const stream = { text: '', close: () => {} };
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      res.setEncoding('utf8');
      res.on('data', (c) => (stream.text += c));
      stream.close = () => req.destroy();
      resolve(stream);
    });
    req.on('error', reject);
  });
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const count = (text, name) => text.split(`event: ${name}\n`).length - 1;

async function withStudio(fn) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-wt-guard-'));
  fs.mkdirSync(path.join(cwd, '.ai'));
  const plan = { projectName: 'demo', overallStatus: 'in_progress', activeMilestoneId: null, milestones: [] };
  fs.writeFileSync(path.join(cwd, '.ai', 'master_plan.json'), JSON.stringify(plan));
  const human = createStudioSession();
  const studio = await startStudioServer({ port: 0, cwd, connections: { dev: null, prod: null }, human });
  const key = new URL(human.launchUrl('http://127.0.0.1:1/')).searchParams.get('key');
  try {
    await fn(studio, cwd, `${STUDIO_KEY_COOKIE}=${key}`);
  } finally {
    await studio.close();
    // Windows may hold the watched dir briefly after close.
    fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

console.log('studio worktree guard and change events');

await test('worktree action without the session key is 403', async () => {
  await withStudio(async (studio) => {
    for (const action of ['merge', 'remove']) {
      const body = { action, taskId: 'task-1' };
      const res = await request(studio.url, 'POST', '/api/pipeline/worktrees/action', { body });
      assert.equal(res.status, 403);
    }
  });
});

await test('worktree action with the key passes the guard', async () => {
  await withStudio(async (studio, cwd, cookie) => {
    const body = { action: 'remove', taskId: 'task-1' };
    const res = await request(studio.url, 'POST', '/api/pipeline/worktrees/action', { cookie, body });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'WORKTREE_NOT_FOUND');
  });
});

// A repo with one agent worktree whose task is still in_progress in the plan.
function makeRunningWorktreeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-wt-running-'));
  fs.mkdirSync(path.join(dir, '.ai'));
  const task = {
    id: 'task-9', title: 'Running', description: 'd', assignedSubagent: 'backend', status: 'in_progress',
    dependencies: [], targetFiles: [], verificationCommand: 'true',
  };
  const plan = {
    projectName: 'demo', overallStatus: 'in_progress', activeMilestoneId: 'm1',
    milestones: [{ id: 'm1', name: 'Milestone', status: 'in_progress', tasks: [task] }],
  };
  fs.writeFileSync(path.join(dir, '.ai', 'master_plan.json'), JSON.stringify(plan));
  const run = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore' });
  run(dir, 'init', '-q', '-b', 'dev');
  run(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'init');
  run(dir, 'worktree', 'add', '-q', '-b', 'agent/task-task-9', `${dir}-task-9`);
  return dir;
}

await test('remove is refused while the task is in progress', async () => {
  const repo = makeRunningWorktreeRepo();
  try {
    await assert.rejects(
      handleWorktreeAction(repo, { action: 'remove', taskId: 'task-9' }),
      (err) => err.code === 'REMOVE_REJECTED' && err.message === 'An agent is still working in this worktree.',
    );
  } finally {
    fs.rmSync(`${repo}-task-9`, { recursive: true, force: true });
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

await test('attention act publishes attention_change once', async () => {
  await withStudio(async (studio, cwd, cookie) => {
    const card = raiseCard(cwd, { kind: 'provider_auth', provider: 'claude-cli', message: 'm', actions: [] });
    const events = await openEvents(studio.url);
    const body = { cardId: card.id, action: 'sign_in' };
    const res = await request(studio.url, 'POST', '/api/pipeline/attention/act', { cookie, body });
    await wait(300);
    events.close();
    assert.equal(res.status, 200);
    assert.equal(count(events.text, 'attention_change'), 1);
  });
});

await test('settings save publishes settings_change once', async () => {
  await withStudio(async (studio, cwd, cookie) => {
    const events = await openEvents(studio.url);
    const body = { settings: {} };
    const res = await request(studio.url, 'PUT', '/api/pipeline/settings', { cookie, body });
    await wait(300);
    events.close();
    assert.equal(res.status, 200);
    assert.equal(count(events.text, 'settings_change'), 1);
  });
});

if (failures) {
  console.error(`${failures} failure(s)`);
  process.exit(1);
}
console.log('all passed');
