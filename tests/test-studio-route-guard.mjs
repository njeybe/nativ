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

const caseLabels = [...serverSource.matchAll(/case '((?:GET|POST|PUT|DELETE) \/[^']*)':/g)];
const changingRoutes = caseLabels
  .map((m) => m[1])
  .filter((route) => /^(POST|PUT|DELETE) /.test(route));

// The statement that opens each changing route's case, before any body is read.
function firstStatementOf(route) {
  const start = caseLabels.find((m) => m[1] === route);
  const next = caseLabels.find((m) => m.index > start.index);
  const block = serverSource.slice(start.index + start[0].length, next ? next.index : serverSource.length);
  return block.replace(/^\s*\{?\s*/, '').split('\n')[0].trim();
}

// The known-path list the server uses for its 405 replies.
const knownBlock = serverSource.match(/const known = \[([\s\S]*?)\];/)[1];
const knownPaths = [...knownBlock.matchAll(/'(\/[^']*)'/g)].map((m) => m[1]);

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

await test('the person check is the first statement of every changing route', () => {
  const late = changingRoutes.filter((route) => firstStatementOf(route) !== 'requireHuman(req, human);');
  assert.deepEqual(late, [], `routes that do something before the person check:\n${late.join('\n')}`);
});

await test('every changing route is in the 405 list, and every listed path has a route', () => {
  const unlisted = changingRoutes.filter((route) => !knownPaths.includes(route.split(' ')[1]));
  assert.deepEqual(unlisted, [], `changing routes missing from the 405 list:\n${unlisted.join('\n')}`);
  const routePaths = caseLabels.map((m) => m[1].split(' ')[1]);
  const orphan = knownPaths.filter((pathname) => !routePaths.includes(pathname));
  assert.deepEqual(orphan, [], `405 list paths with no route case:\n${orphan.join('\n')}`);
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
