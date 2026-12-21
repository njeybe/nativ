// Studio API contract: every route Studio uses answers with a body the shared zod schemas accept.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { startStudioServer } from '../dist/server/studio-server.js';
import { STUDIO_KEY_COOKIE, createStudioSession } from '../dist/server/studio-session.js';
import { raiseCard } from '../dist/core/attention.js';
import { appendEvent } from '../dist/core/activity/event-log.js';
import { escalationStore } from '../dist/modules/governance/index.js';
import {
  STUDIO_API_SCHEMAS, STUDIO_API_VERSION, activityResponse, checkCompatibility, escalationsResponse,
} from '../dist/modules/studio-api/index.js';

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

const IDS = ['claude-cli', 'claude-api', 'codex-cli', 'openai-api', 'gemini-cli', 'gemini-api', 'antigravity-cli'];

// Real records written by Core's own code, so the item schemas see what Studio will see.
function seedRecords(dir) {
  escalationStore.appendEscalation(dir, (id) => ({
    id, taskId: 'task-1', type: 'schema_flaw', summary: 'needs a column',
    status: 'pending_review', timestamp: new Date().toISOString(),
  }), { style: 'sequential' });
  const lane = { id: 'agent-1', role: 'backend', model: 'claude-sonnet-5-5' };
  const task = { id: 'task-1', via: 'env' };
  const at = () => new Date().toISOString();
  const events = [
    { kind: 'agent', data: { phase: 'start' } },
    { kind: 'tool', data: { name: 'Edit', ok: true } },
  ];
  for (const { kind, data } of events) {
    const ok = appendEvent(dir, { v: 1, at: at(), kind, src: 'hook', lane, task, data });
    assert.ok(ok, 'event written');
  }
}

// Provider state is pre-cached so no provider CLI is spawned and nothing leaves the machine.
function makeProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-studio-contract-'));
  fs.mkdirSync(path.join(dir, '.ai'));
  fs.mkdirSync(path.join(dir, '.nativ'));
  const task = {
    id: 'task-1', title: 'T', description: 'd', status: 'pending', dependencies: [],
    acceptanceCriteria: ['AC-01: Looks right'],
    acceptanceMap: { criteria: { 'AC-01': { review: 'Looks right' } }, checks: {} },
  };
  const milestone = { id: 'm1', name: 'M', status: 'pending', tasks: [task] };
  const plan = {
    projectName: 'demo', overallStatus: 'in_progress', activeMilestoneId: 'm1', milestones: [milestone],
  };
  fs.writeFileSync(path.join(dir, '.ai', 'master_plan.json'), JSON.stringify(plan));
  const checkedAt = new Date().toISOString();
  const state = {};
  const models = {};
  for (const id of IDS) {
    const ok = id === 'claude-cli';
    state[id] = {
      id, state: ok ? 'connected' : 'signed-out', via: ok ? 'subscription' : null, expiresAt: null, checkedAt,
    };
    models[id] = { fetchedAt: checkedAt, models: [{ id: `${id}-m`, label: 'M', efforts: null, tier: 1 }] };
  }
  fs.writeFileSync(path.join(dir, '.nativ', 'provider-state.json'), JSON.stringify(state));
  fs.writeFileSync(path.join(dir, '.nativ', 'models-cache.json'), JSON.stringify(models));
  seedRecords(dir);
  return dir;
}

async function withStudio(fn) {
  const cwd = makeProject();
  const human = createStudioSession();
  const studio = await startStudioServer({
    port: 0, host: '127.0.0.1', cwd, connections: { dev: null, prod: null }, human,
  });
  const key = new URL(human.launchUrl('http://127.0.0.1:1/')).searchParams.get('key');
  try {
    await fn(studio, cwd, `${STUDIO_KEY_COOKIE}=${key}`);
  } finally {
    await studio.close();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

function validate(route, res) {
  assert.equal(res.status, 200, `${route}: ${JSON.stringify(res.body)}`);
  const parsed = STUDIO_API_SCHEMAS[route].safeParse(res.body);
  assert.ok(parsed.success, `${route}: ${parsed.success ? '' : parsed.error.message}`);
}

console.log('studio api contract');

await test('every contract route returns a body the schemas accept', async () => {
  await withStudio(async (studio, cwd, cookie) => {
    const card = raiseCard(cwd, {
      kind: 'provider_auth', provider: 'claude-cli', message: 'm', actions: [], roles: ['worker'],
    });
    const routes = [
      ['GET', '/api/pipeline/version', {}],
      ['GET', '/api/pipeline/session', { cookie }],
      ['GET', '/api/pipeline/tasks', {}],
      ['GET', '/api/pipeline/activity?windowMinutes=60&limit=300', {}],
      ['GET', '/api/pipeline/escalations?status=pending_review', {}],
      ['GET', '/api/pipeline/attention', {}],
      ['POST', '/api/pipeline/attention/act', { cookie, body: { cardId: card.id, action: 'sign_in' } }],
      ['GET', '/api/pipeline/providers', {}],
      ['GET', '/api/pipeline/settings', {}],
      ['PUT', '/api/pipeline/settings', { cookie, body: { settings: {} } }],
      ['GET', '/api/pipeline/proofs?task=task-1', {}],
      [
        'POST', '/api/pipeline/proofs/decide',
        { cookie, body: { task: 'task-1', criterion: 'AC-01', result: 'pass' } },
      ],
    ];
    for (const [method, url, options] of routes) {
      const route = `${method} ${url.split('?')[0]}`;
      validate(route, await request(studio.url, method, url, options));
    }
    assert.equal(Object.keys(STUDIO_API_SCHEMAS).length, routes.length);
  });
});

const laneSchema = activityResponse.shape.lanes.element;
const eventSchema = activityResponse.shape.events.element;
const escalationSchema = escalationsResponse.shape.escalations.element;

async function fetchRecords(studio) {
  const activity = await request(studio.url, 'GET', '/api/pipeline/activity?windowMinutes=60&limit=300');
  const escalations = await request(studio.url, 'GET', '/api/pipeline/escalations?status=pending_review');
  return { activity: activity.body, escalations: escalations.body.escalations };
}

function assertAll(schema, items, label) {
  assert.ok(items.length > 0, `${label} is not empty`);
  for (const item of items) {
    const parsed = schema.safeParse(item);
    assert.ok(parsed.success, `${label}: ${parsed.success ? '' : parsed.error.message}`);
  }
}

await test('deciding a proof without the human session is refused', async () => {
  await withStudio(async (studio) => {
    const body = { task: 'task-1', criterion: 'AC-01', result: 'pass' };
    const res = await request(studio.url, 'POST', '/api/pipeline/proofs/decide', { body });
    assert.equal(res.status, 403);
  });
});

await test('real escalations, lanes and events pass the item schemas', async () => {
  await withStudio(async (studio) => {
    const { activity, escalations } = await fetchRecords(studio);
    assertAll(escalationSchema, escalations, 'escalations');
    assertAll(laneSchema, activity.lanes, 'lanes');
    assertAll(eventSchema, activity.events, 'events');
  });
});

await test('a wrongly typed record fails its item schema', async () => {
  await withStudio(async (studio) => {
    const { activity, escalations } = await fetchRecords(studio);
    assert.equal(escalationSchema.safeParse({ ...escalations[0], timestamp: 5 }).success, false);
    const { startedAt, ...noStart } = activity.lanes[0];
    assert.equal(laneSchema.safeParse(noStart).success, false);
    assert.equal(eventSchema.safeParse({ ...activity.events[0], data: 'x' }).success, false);
  });
});

await test('GET /version matches the contract and needs no key', async () => {
  await withStudio(async (studio) => {
    const res = await request(studio.url, 'GET', '/api/pipeline/version');
    assert.equal(res.status, 200);
    assert.equal(res.body.api, STUDIO_API_VERSION);
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    assert.equal(res.body.core, pkg.version);
  });
});

await test('a schema rejects a body missing a required field', () => {
  const schema = STUDIO_API_SCHEMAS['GET /api/pipeline/session'];
  assert.equal(schema.safeParse({ ok: true }).success, false);
  assert.equal(schema.safeParse({ ok: true, human: false, more: 1 }).success, true);
});

await test('checkCompatibility follows the major and minor rule', () => {
  assert.deepEqual(checkCompatibility('1.2.0', '1.0.0'), { ok: true });
  assert.deepEqual(checkCompatibility('1.0.5', '1.0.0'), { ok: true });
  assert.equal(checkCompatibility('2.0.0', '1.0.0').ok, false);
  assert.equal(checkCompatibility('1.0.0', '2.0.0').ok, false);
  const older = checkCompatibility('1.0.0', '1.1.0');
  assert.equal(older.ok, false);
  assert.match(older.reason, /older/);
  assert.equal(checkCompatibility('bad', '1.0.0').ok, false);
});

if (failures > 0) {
  console.error(`${failures} failed`);
  process.exit(1);
}
