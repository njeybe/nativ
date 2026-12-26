// Every Studio route that changes something refuses a request without the owner key cookie.
// The route list is read from the server source, so a new POST, PUT or DELETE route is covered at once.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { startStudioServer } from '../dist/server/studio-server.js';
import { createStudioSession } from '../dist/server/studio-session.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverSource = fs.readFileSync(path.join(root, 'src', 'server', 'studio-server.ts'), 'utf8');

// Routes that change nothing and may run without the key. None today.
const UNGUARDED_EXCEPTIONS = new Map();

const changingRoutes = [...serverSource.matchAll(/case '((?:POST|PUT|DELETE) \/[^']*)':/g)].map((m) => m[1]);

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

console.log('studio route guard');

await test('the server source lists changing routes to check', () => {
  assert.ok(changingRoutes.length > 20, `only ${changingRoutes.length} changing routes found`);
});

await test('every POST, PUT and DELETE route refuses a request without the key cookie', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-route-guard-'));
  fs.mkdirSync(path.join(cwd, '.ai'));
  const plan = { projectName: 'demo', overallStatus: 'in_progress', activeMilestoneId: null, milestones: [] };
  fs.writeFileSync(path.join(cwd, '.ai', 'master_plan.json'), JSON.stringify(plan));
  const human = createStudioSession();
  const studio = await startStudioServer({ port: 0, cwd, connections: { dev: null, prod: null }, human });
  try {
    const failed = [];
    for (const route of changingRoutes) {
      if (UNGUARDED_EXCEPTIONS.has(route)) continue;
      const [method, pathname] = route.split(' ');
      const res = await fetch(`${studio.url}${pathname}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const body = await res.json().catch(() => null);
      // Older routes answer { error: { code } }; newer ones answer { code } at the top level.
      const code = body?.code ?? body?.error?.code;
      if (res.status !== 403 || code !== 'HUMAN_KEY_REQUIRED') {
        failed.push(`${route} -> ${res.status} ${code ?? ''}`);
      }
    }
    assert.deepEqual(failed, [], `routes without the key guard:\n${failed.join('\n')}`);
  } finally {
    await studio.close();
    fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

if (failures) {
  console.error(`${failures} failure(s)`);
  process.exit(1);
}
console.log('all passed');
