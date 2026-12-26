// Studio digest routes: listing, keyed undo and seen, review run validation and busy answer.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { startStudioServer } from '../dist/server/studio-server.js';
import { STUDIO_KEY_COOKIE, createStudioSession } from '../dist/server/studio-session.js';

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

function makeProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-digest-api-'));
  fs.mkdirSync(path.join(dir, '.ai'));
  fs.mkdirSync(path.join(dir, '.nativ'));
  fs.writeFileSync(path.join(dir, '.nativ', 'config.json'), JSON.stringify({ review: { auto: false } }));
  const plan = { projectName: 'demo', overallStatus: 'in_progress', activeMilestoneId: 'm1',
    milestones: [{ id: 'm1', name: 'now', status: 'in_progress', tasks: [] }] };
  fs.writeFileSync(path.join(dir, '.ai', 'master_plan.json'), JSON.stringify(plan));
  return dir;
}

async function withStudio(fn) {
  const cwd = makeProject();
  const human = createStudioSession();
  const studio = await startStudioServer({ port: 0, cwd, connections: { dev: null, prod: null }, human });
  const key = new URL(human.launchUrl('http://127.0.0.1:1/')).searchParams.get('key');
  try {
    await fn(studio, cwd, `${STUDIO_KEY_COOKIE}=${key}`);
  } finally {
    await studio.close();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

const P = '/api/pipeline';
console.log('studio digest routes');

await test('GET /digest lists an empty digest and rejects a bad kind', async () => {
  await withStudio(async (studio) => {
    const r = await request(studio.url, 'GET', `${P}/digest`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true, entries: [], unread: 0 });
    const bad = await request(studio.url, 'GET', `${P}/digest?kind=nope`);
    assert.equal(bad.status, 400);
  });
});

await test('undo and seen need the key', async () => {
  await withStudio(async (studio, _cwd, cookie) => {
    const body = { id: 'rd-001' };
    assert.equal((await request(studio.url, 'POST', `${P}/digest/undo`, { body })).status, 403);
    assert.equal((await request(studio.url, 'POST', `${P}/digest/seen`, { body: { ids: 'all' } })).status, 403);
    const missing = await request(studio.url, 'POST', `${P}/digest/undo`, { body, cookie });
    assert.equal(missing.status, 400);
    assert.equal(missing.body.code, 'DIGEST_NOT_FOUND');
    const seen = await request(studio.url, 'POST', `${P}/digest/seen`, { body: { ids: 'all' }, cookie });
    assert.deepEqual(seen.body, { ok: true, marked: 0 });
    const bad = await request(studio.url, 'POST', `${P}/digest/seen`, { body: { ids: 5 }, cookie });
    assert.equal(bad.status, 400);
  });
});

await test('review run validates, answers 409 while the lock is held, 202 otherwise', async () => {
  await withStudio(async (studio, cwd, cookie) => {
    const bad = await request(studio.url, 'POST', `${P}/review/run`, { body: { kind: 'x' }, cookie });
    assert.equal(bad.status, 400);
    fs.mkdirSync(path.join(cwd, '.nativ', 'review.lock'));
    const busy = await request(studio.url, 'POST', `${P}/review/run`, { body: {}, cookie });
    assert.equal(busy.status, 409);
    assert.equal(busy.body.code, 'REVIEW_IN_PROGRESS');
    fs.rmSync(path.join(cwd, '.nativ', 'review.lock'), { recursive: true });
    const ok = await request(studio.url, 'POST', `${P}/review/run`, { body: {}, cookie });
    assert.equal(ok.status, 202);
    assert.deepEqual(ok.body, { ok: true, started: true });
    await new Promise((r) => setTimeout(r, 300));
  });
});

if (failures) process.exit(1);
