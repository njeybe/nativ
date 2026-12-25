import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JourneyDriverError, withDriver } from '../dist/core/acceptance/journey-driver.js';

const root = mkdtempSync(join(tmpdir(), 'nativ-test-driver-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const grandchild = `
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const kid = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
fs.writeFileSync('kid.pid', String(kid.pid));
`;
writeFileSync(join(root, 'ok.js'), `${grandchild}
require('node:http').createServer((req, res) => {
  if (req.url === '/die') process.exit(1);
  res.end(JSON.stringify(process.env));
}).listen(Number(process.env.PORT), '127.0.0.1');
`);
writeFileSync(join(root, 'crash.js'), "console.log('boom line'); process.exit(3);\n");
writeFileSync(join(root, 'hang.js'), "console.log('still booting'); setInterval(() => {}, 1000);\n");

const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};
const portOpen = (port) => new Promise((resolve) => {
  const s = net.connect({ port, host: '127.0.0.1' });
  s.once('connect', () => { s.destroy(); resolve(true); });
  s.once('error', () => resolve(false));
});
const get = (url) => new Promise((resolve, reject) => {
  import('node:http').then(({ default: http }) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve(body));
    }).on('error', reject);
  });
});
const config = (file, extra = {}) => ({
  kind: 'api', cwd: root, setting: { start: `node ${file}`, health: '/', readyMs: 3000 }, ...extra,
});

async function assertClean(ctx) {
  const pidFile = join(root, 'kid.pid');
  if (existsSync(pidFile)) {
    const pid = Number(readFileSync(pidFile, 'utf-8'));
    for (let i = 0; i < 20 && alive(pid); i++) await sleep(100);
    assert.equal(alive(pid), false, 'process tree left running');
    rmSync(pidFile);
  }
  assert.equal(await portOpen(ctx.port), false, 'port still bound');
  assert.equal(existsSync(ctx.dir), false, 'scratch folder left');
}

// AC-01 and AC-03: pass, env allowlist
process.env.SECRET_TOKEN = 'leak-me';
process.env.ALLOWED_VAR = 'fine';
let ctx;
await withDriver(config('ok.js', { verifyEnv: ['ALLOWED_VAR'] }), async (c) => {
  ctx = c;
  const env = JSON.parse(await get(`${c.url}/`));
  assert.equal(env.SECRET_TOKEN, undefined);
  assert.equal(env.ALLOWED_VAR, 'fine');
  assert.equal(env.PORT, String(c.port));
  assert.equal(env.NATIV_JOURNEY_URL, c.url);
  assert.equal(env.NATIV_JOURNEY_DIR, c.dir);
  assert.equal(existsSync(c.dir), true);
});
await assertClean(ctx);

// AC-01: failing journey
await assert.rejects(
  withDriver(config('ok.js'), async (c) => { ctx = c; throw new Error('journey broke'); }),
  (e) => e instanceof JourneyDriverError && e.step === 'run' && /journey broke/.test(e.message),
);
await assertClean(ctx);

// AC-01: the app crashes during the run
await withDriver(config('ok.js'), async (c) => {
  ctx = c;
  await get(`${c.url}/die`).catch(() => '');
  await sleep(200);
});
await assertClean(ctx);

// AC-02 and AC-01: early exit and timeout fail at step ready with output
let early;
await assert.rejects(
  withDriver(config('crash.js'), async () => {}),
  (e) => { early = e; return e.step === 'ready' && e.lastLines.includes('boom line'); },
);
await assertClean(early);
let slow;
await assert.rejects(
  withDriver(
    { ...config('hang.js'), setting: { start: 'node hang.js', health: '/', readyMs: 1000 } },
    async () => {},
  ),
  (e) => { slow = e; return e.step === 'ready' && e.lastLines.includes('still booting'); },
);
await assertClean(slow);

// No start command names the setting
await assert.rejects(
  withDriver({ kind: 'web', cwd: root }, async () => {}),
  (e) => e.step === 'start' && /journeys\.drivers\.web\.start/.test(e.message),
);

// cli starts nothing
await withDriver({ kind: 'cli', cwd: root }, async (c) => {
  assert.equal(c.port, null);
  assert.equal(existsSync(c.dir), true);
  ctx = c;
});
assert.equal(existsSync(ctx.dir), false);

// AC-04: two runs at once get different ports
const ports = [];
const hold = (c) => { ports.push(c.port); return sleep(500); };
await Promise.all([withDriver(config('ok.js'), hold), withDriver(config('ok.js'), hold)]);
assert.equal(ports.length, 2);
assert.notEqual(ports[0], ports[1]);

rmSync(root, { recursive: true, force: true });
console.log('journey driver ok');
