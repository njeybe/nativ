// New Studio launcher: Core plus a forked host, with small fake hosts in a temp studioDir.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-new-launch-'));
process.env.NATIV_HOME = path.join(tmp, 'home');
const { runNewStudio } = await import('../src/commands/studio.ts');

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ok  ${name}`);
  } catch (err) {
    failures++;
    console.log(`  FAIL ${name}\n       ${err.message}`);
  } finally {
    process.exitCode = undefined;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let counter = 0;

// body runs inside the fake host after it got the start message `msg`.
function fakeStudio(body) {
  const dir = path.join(tmp, `studio-${counter++}`);
  fs.mkdirSync(path.join(dir, 'web'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'web', 'index.html'), '<html></html>');
  const record = path.join(dir, 'record.json');
  const script = `
import fs from 'node:fs';
const record = ${JSON.stringify(record)};
process.on('message', async (msg) => {
  if (msg.type === 'stop') process.exit(0);
  if (msg.type !== 'start') return;
  fs.writeFileSync(record, JSON.stringify({ msg, argv: process.argv, env: process.env, pid: process.pid }));
  ${body}
});
`;
  fs.writeFileSync(path.join(dir, 'host.mjs'), script);
  return { dir, record, read: () => JSON.parse(fs.readFileSync(record, 'utf8')) };
}

function capture() {
  const lines = [];
  const log = console.log;
  const error = console.error;
  console.log = (...a) => lines.push(a.join(' '));
  console.error = (...a) => lines.push(a.join(' '));
  return { lines, restore: () => { console.log = log; console.error = error; } };
}

function portOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function fakeTerminal() {
  const realStdin = Object.getOwnPropertyDescriptor(process, 'stdin');
  const stdout = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
  const rawCalls = [];
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = (on) => { rawCalls.push(on); return stdin; };
  Object.defineProperty(process, 'stdin', { value: stdin, configurable: true });
  Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true });
  const restore = () => {
    Object.defineProperty(process, 'stdin', realStdin);
    if (stdout) Object.defineProperty(process.stdout, 'isTTY', stdout);
    else delete process.stdout.isTTY;
  };
  return { stdin, rawCalls, restore };
}

const project = path.join(tmp, 'project');
fs.mkdirSync(project, { recursive: true });

async function launch(studio, extra = {}, whileRunning = async () => {}) {
  const opened = [];
  const out = capture();
  const { folder = project, ...options } = extra;
  try {
    const run = runNewStudio(folder, { studioDir: studio.dir, opener: (u) => opened.push(u), ...options });
    await whileRunning(opened);
    await run;
  } finally {
    out.restore();
  }
  return { opened, lines: out.lines };
}

async function until(check, what) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await sleep(50);
  }
  throw new Error(`timed out waiting for ${what}`);
}

console.log('new studio launcher');

await test('ready opens openUrl, host exit 0 closes Core', async () => {
  const studio = fakeStudio(`
    process.send({ type: 'ready', url: 'http://127.0.0.1:1/', openUrl: 'http://127.0.0.1:1/?s=1' });
    setTimeout(() => process.exit(0), 200);`);
  const { opened } = await launch(studio);
  assert.deepEqual(opened, ['http://127.0.0.1:1/?s=1']);
  assert.equal(await portOpen(studio.read().msg.corePort), false);
  assert.equal(process.exitCode, undefined);
});

await test('a null openUrl opens url; open false opens nothing', async () => {
  const body = `process.send({ type: 'ready', url: 'http://127.0.0.1:2/', openUrl: null });
    setTimeout(() => process.exit(0), 100);`;
  const first = await launch(fakeStudio(body));
  assert.deepEqual(first.opened, ['http://127.0.0.1:2/']);
  const second = await launch(fakeStudio(body), { open: false });
  assert.deepEqual(second.opened, []);
});

await test('open from the host opens only its own sign-in link, or prints it with open false', async () => {
  const good = 'http://127.0.0.1:4790/api/open?token=abc';
  const refused = [
    'http://127.0.0.1:4791/api/open?token=abc',
    'http://127.0.0.1:4790/?token=abc',
    'https://127.0.0.1:4790/api/open?token=abc',
    'http://example.com:4790/api/open?token=abc',
    'not a url',
  ];
  const sends = [...refused, good]
    .map((url) => `process.send({ type: 'open', url: ${JSON.stringify(url)} });`)
    .join('\n    ');
  const studio = fakeStudio(`
    process.send({ type: 'ready', url: 'http://127.0.0.1:4790/', openUrl: null });
    ${sends}
    setTimeout(() => process.exit(0), 300);`);
  const { opened } = await launch(studio);
  assert.deepEqual(opened, ['http://127.0.0.1:4790/', good]);
  const quiet = await launch(studio, { open: false });
  assert.deepEqual(quiet.opened, []);
  assert.ok(quiet.lines.includes('Sign in: ' + good));
  assert.ok(!quiet.lines.some((line) => refused.some((url) => line.includes(url))));
});

await test('an Enter link prints the open line and the link, or only the link with --no-open', async () => {
  const link = 'http://127.0.0.1:4790/api/open?token=' + 'a'.repeat(64);
  const studio = fakeStudio(`
    process.send({ type: 'ready', url: 'http://127.0.0.1:4790/', openUrl: null });
    process.send({ type: 'open', url: ${JSON.stringify(link)} });
    setTimeout(() => process.exit(0), 300);`);
  const opened = await launch(studio);
  assert.ok(opened.lines.includes('Opening Studio in your browser.'));
  assert.ok(opened.lines.includes('If it did not open, use this link: ' + link));
  const quiet = await launch(studio, { open: false });
  assert.ok(quiet.lines.includes('Sign in: ' + link));
  assert.ok(!quiet.lines.includes('Opening Studio in your browser.'));
});

await test('a failed start prints the --legacy hint and sets exit code 1', async () => {
  const studio = fakeStudio(`process.send({ type: 'failed', message: 'Port 4790 is busy.' });
    setTimeout(() => process.exit(1), 50);`);
  const { opened, lines } = await launch(studio);
  assert.equal(process.exitCode, 1);
  assert.deepEqual(opened, []);
  assert.ok(lines.some((l) => l.includes('Port 4790 is busy.')));
  assert.ok(lines.some((l) => l.includes('To open the previous Studio: nativ studio --legacy')));
  assert.equal(await portOpen(studio.read().msg.corePort), false);
});

await test('a host that dies before ready counts as a failed start', async () => {
  const { lines } = await launch(fakeStudio('process.exit(3);'));
  assert.equal(process.exitCode, 1);
  assert.ok(lines.some((l) => l.includes('--legacy')));
});

await test('a crash after ready keeps Core answering until Ctrl+C', async () => {
  const studio = fakeStudio(`
    process.send({ type: 'ready', url: 'http://127.0.0.1:3/', openUrl: null });
    setTimeout(() => process.exit(7), 100);`);
  const terminal = fakeTerminal();
  let result;
  try {
    result = await launch(studio, {}, async () => {
      await until(() => terminal.rawCalls.includes(true), 'terminal wait');
      const res = await fetch(`http://127.0.0.1:${studio.read().msg.corePort}/`);
      assert.ok(res.status < 500);
      assert.ok((await res.text()).includes('<title>Nativ Studio</title>'));
      process.emit('SIGINT');
    });
  } finally {
    terminal.restore();
  }
  assert.equal(terminal.rawCalls.at(-1), false);
  assert.ok(result.lines.some((l) => l.includes('The Studio window stopped working. nativ is still running.')));
  assert.ok(result.lines.some((l) => l.includes('?key=')));
  assert.equal(await portOpen(studio.read().msg.corePort), false);
});

await test('the 0x03 byte alone ends the wait after a crash and frees the terminal', async () => {
  const studio = fakeStudio(`
    process.send({ type: 'ready', url: 'http://127.0.0.1:5/', openUrl: null });
    setTimeout(() => process.exit(7), 100);`);
  const terminal = fakeTerminal();
  try {
    await launch(studio, {}, async () => {
      await until(() => terminal.rawCalls.includes(true), 'terminal wait');
      terminal.stdin.write(Buffer.from([0x03]));
    });
    assert.equal(terminal.rawCalls.at(-1), false);
    assert.equal(terminal.stdin.isPaused(), true);
  } finally {
    terminal.restore();
  }
  assert.equal(await portOpen(studio.read().msg.corePort), false);
});

await test('a stop leaves no child process and no open port', async () => {
  const studio = fakeStudio(`process.send({ type: 'ready', url: 'http://127.0.0.1:4/', openUrl: null });`);
  await launch(studio, {}, async (opened) => {
    await until(() => opened.length > 0, 'ready');
    process.emit('SIGTERM');
  });
  const { pid, msg } = studio.read();
  assert.equal(alive(pid), false);
  assert.equal(await portOpen(msg.corePort), false);
  assert.equal(process.exitCode, undefined);
});

await test('a host that ignores stop is killed after the grace period', async () => {
  const studio = fakeStudio(`
    process.removeAllListeners('message');
    process.send({ type: 'ready', url: 'http://127.0.0.1:5/', openUrl: null });
    setInterval(() => {}, 1000);`);
  await launch(studio, {}, async (opened) => {
    await until(() => opened.length > 0, 'ready');
    process.emit('SIGINT');
  });
  assert.equal(alive(studio.read().pid), false);
  assert.equal(await portOpen(studio.read().msg.corePort), false);
});

await test('the Core key is in neither argv nor environment', async () => {
  const studio = fakeStudio(`process.send({ type: 'ready', url: 'http://x/', openUrl: null });
    setTimeout(() => process.exit(0), 100);`);
  const terminal = fakeTerminal();
  try {
    await launch(studio);
  } finally {
    terminal.restore();
  }
  const { msg, argv, env } = studio.read();
  assert.equal(msg.interactive, true);
  const key = new URL(msg.launchLink).searchParams.get('key');
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(argv.some((a) => a.includes(key)), false);
  assert.equal(Object.values(env).some((v) => String(v).includes(key)), false);
});

await test('a headless start sends launchLink null', async () => {
  const studio = fakeStudio(`process.send({ type: 'ready', url: 'http://x/', openUrl: null });
    setTimeout(() => process.exit(0), 100);`);
  await launch(studio, { port: '4791' });
  const { msg } = studio.read();
  assert.equal(msg.launchLink, null);
  assert.equal(msg.interactive, false);
  assert.equal(msg.port, 4791);
  assert.equal(msg.web, path.join(studio.dir, 'web'));
});

await test('the start message sends no address fields', async () => {
  const studio = fakeStudio(`process.send({ type: 'ready', url: 'http://x/', openUrl: null });
    setTimeout(() => process.exit(0), 100);`);
  await launch(studio);
  const { msg } = studio.read();
  assert.equal(Object.hasOwn(msg, 'origin'), false);
  assert.equal(Object.hasOwn(msg, 'contact'), false);
  assert.equal(Object.hasOwn(msg, 'savedAddress'), false);
});

await test('a missing build falls back to the previous Studio with the reason', async () => {
  const empty = { dir: path.join(tmp, 'no-build-2') };
  fs.mkdirSync(empty.dir, { recursive: true });
  const { lines } = await launch(empty, { port: 'nope', open: false });
  const reason = 'The new Studio is not part of this install. Opening the previous Studio instead.';
  assert.ok(lines.includes(reason));
  // The previous Studio ran and rejected the bad port.
  assert.equal(process.exitCode, 1);
  assert.ok(lines.some((l) => l.includes('Invalid --port')));
});

// On Windows a kill always ends the process, so the SIGTERM handler is only added elsewhere.
const ignoresStop = (url) => `
    process.removeAllListeners('message');
    ${process.platform === 'win32' ? '' : "process.on('SIGTERM', () => {});"}
    process.send({ type: 'ready', url: '${url}', openUrl: null });
    setInterval(() => {}, 1000);`;

await test('SIGHUP closes Core and stops the host, as SIGTERM does', async () => {
  const studio = fakeStudio(`process.send({ type: 'ready', url: 'http://127.0.0.1:6/', openUrl: null });`);
  await launch(studio, {}, async (opened) => {
    await until(() => opened.length > 0, 'ready');
    process.emit('SIGHUP', 'SIGHUP');
  });
  assert.equal(alive(studio.read().pid), false);
  assert.equal(await portOpen(studio.read().msg.corePort), false);
  assert.equal(process.exitCode, undefined);
});

await test('a host that ignores stop and SIGTERM is killed within the grace period', async () => {
  const studio = fakeStudio(ignoresStop('http://127.0.0.1:7/'));
  let stoppedAt = 0;
  await launch(studio, {}, async (opened) => {
    await until(() => opened.length > 0, 'ready');
    stoppedAt = Date.now();
    process.emit('SIGINT', 'SIGINT');
  });
  assert.ok(Date.now() - stoppedAt < 4000, 'launcher waited past the grace period');
  assert.equal(alive(studio.read().pid), false);
  assert.equal(await portOpen(studio.read().msg.corePort), false);
});

await test('a second signal force-kills a host that is still stopping', async () => {
  const studio = fakeStudio(ignoresStop('http://127.0.0.1:8/'));
  let stoppedAt = 0;
  await launch(studio, {}, async (opened) => {
    await until(() => opened.length > 0, 'ready');
    stoppedAt = Date.now();
    process.emit('SIGINT', 'SIGINT');
    process.emit('SIGINT', 'SIGINT');
  });
  assert.ok(Date.now() - stoppedAt < 2000, 'second signal waited for the grace period');
  assert.equal(alive(studio.read().pid), false);
  assert.equal(await portOpen(studio.read().msg.corePort), false);
});

await test('SIGHUP during the wait after a crash stops Core and frees the terminal', async () => {
  const studio = fakeStudio(`
    process.send({ type: 'ready', url: 'http://127.0.0.1:9/', openUrl: null });
    setTimeout(() => process.exit(7), 100);`);
  const terminal = fakeTerminal();
  try {
    await launch(studio, {}, async () => {
      await until(() => terminal.rawCalls.includes(true), 'terminal wait');
      process.emit('SIGHUP', 'SIGHUP');
    });
    assert.equal(terminal.rawCalls.at(-1), false);
  } finally {
    terminal.restore();
  }
  assert.equal(await portOpen(studio.read().msg.corePort), false);
});

// The CLI builds its options from the command record, so a removed flag must be absent there.
const { STUDIO_RECORDS } = await import('../src/commands/registry/core.ts');

await test('nativ studio no longer declares --origin or --contact', async () => {
  const flags = STUDIO_RECORDS[0].cli.options.map((option) => option.flags);
  assert.equal(flags.includes('--origin <url>'), false);
  assert.equal(flags.includes('--contact <mailto>'), false);
  assert.ok(flags.includes('--no-open'));
});

fs.rmSync(tmp, { recursive: true, force: true });
if (failures > 0) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log('\nPASS');
process.exit(0);
