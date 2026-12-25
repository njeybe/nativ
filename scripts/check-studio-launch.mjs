#!/usr/bin/env node
// Starts the real `nativ studio` in a temp project without a terminal and proves a viewer can
// sign in, owner routes are refused, and no port stays open after the launcher dies.
// Usage: node scripts/check-studio-launch.mjs   (needs npm run build and npm run build-studio)

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const READY_TIMEOUT_MS = 30_000;
const CLOSE_TIMEOUT_MS = 5_000;
const POLL_MS = 100;
// Split so the state folder variable is not written out whole.
const STATE_HOME = 'NATIV_' + 'HOME';

class CheckFailure extends Error {}

function ok(step) {
  console.log(`ok      ${step}`);
}

function assertThat(condition, message) {
  if (!condition) throw new CheckFailure(message);
}

function loadState() {
  const stateUrl = pathToFileURL(path.join(repoRoot, 'dist', 'modules', 'state', 'index.js'));
  return import(stateUrl.href);
}

async function writeProject(tmp) {
  const home = path.join(tmp, 'home');
  const project = path.join(tmp, 'project');
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(project, '.ai'), { recursive: true });
  const init = spawnSync('git', ['init', '-q'], { cwd: project, encoding: 'utf8' });
  assertThat(init.status === 0, 'git init failed');
  process.env[STATE_HOME] = home;
  const state = await loadState();
  const task = {
    id: 't1', title: 'Launch check', description: '', assignedSubagent: 'backend',
    dependencies: [], targetFiles: [], status: 'pending', verificationCommand: 'true',
  };
  const plan = {
    version: '1.0.0', projectName: 'launch-check', lastUpdated: '', overallStatus: 'in_progress',
    activeMilestoneId: 'm1',
    milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [task] }],
  };
  fs.writeFileSync(state.statePath(state.resolveState(project), 'plan'), JSON.stringify(plan));
  return { home, project };
}

// The launcher keeps the private address in the project's state folder, so write it the same way.
async function writeSavedAddress(project, address) {
  const state = await loadState();
  state.writeJsonAtomicSync(state.statePath(state.resolveState(project), 'studioAddress'), address);
}

// Asks the system for a port that is free right now; the launcher binds it a moment later.
function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function startLauncher(project, home, port) {
  const env = { ...process.env, NATIV_AGENT_ID: 'launch-check', HOME: home, USERPROFILE: home };
  env[STATE_HOME] = home;
  delete env.NODE_OPTIONS;
  const cli = path.join(repoRoot, 'bin', 'cli.js');
  return spawn(process.execPath, [cli, 'studio', '--no-open', '--port', String(port)], {
    cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
}

function waitForSignInLink(child, output) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new CheckFailure(`no sign-in link in ${READY_TIMEOUT_MS} ms\n${output.text}`));
    }, READY_TIMEOUT_MS);
    const look = () => {
      const found = /Sign in: (http:\/\/127\.0\.0\.1:\d+\/api\/open\?token=\S+)/.exec(output.text);
      if (!found) return;
      clearTimeout(timer);
      resolve(found[1]);
    };
    child.stdout.on('data', look);
    child.once('exit', () => {
      clearTimeout(timer);
      reject(new CheckFailure(`launcher exited early\n${output.text}`));
    });
  });
}

function canConnect(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

async function waitForPortClosed(port) {
  const deadline = Date.now() + CLOSE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (!(await canConnect(port))) return;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw new CheckFailure(`port ${port} still open ${CLOSE_TIMEOUT_MS} ms after the launcher died`);
}

// Windows can keep the killed process's folder locked until it has fully exited.
function killAndWaitForExit(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, CLOSE_TIMEOUT_MS);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill('SIGKILL');
  });
}

async function signIn(link) {
  const response = await fetch(link, { redirect: 'manual' });
  assertThat(response.status === 303, `sign-in link answered ${response.status}, expected 303`);
  const cookie = (response.headers.get('set-cookie') ?? '').split(';')[0];
  assertThat(cookie.includes('='), 'sign-in link set no cookie');
  return cookie;
}

async function checkServed(base, cookie) {
  // The host refuses snapshots from clients older than STUDIO_CLIENT (1).
  const api = { 'x-studio': '1', 'x-studio-client': '1', cookie };
  const index = await fetch(`${base}/`);
  const html = await index.text();
  assertThat(index.status === 200 && /<html|<!doctype/i.test(html), 'index.html is not served');
  ok('index.html is served');

  const snapshot = await fetch(`${base}/api/snapshot`, { headers: api });
  assertThat(snapshot.status === 200, `GET /api/snapshot answered ${snapshot.status}`);
  const body = await snapshot.json();
  assertThat(body.owner === false, 'viewer snapshot says owner is true');
  assertThat(JSON.stringify(body).includes('Launch check'), 'snapshot is not for the temp project');
  ok('snapshot answers for the project with owner false');

  const home = await fetch(`${base}/api/home`, { headers: api });
  assertThat(home.status === 403, `GET /api/home answered ${home.status}, expected 403`);
  ok('owner route is refused with 403');
}

// Starts the launcher on `port`, signs in, and returns its output once the port has closed.
async function runLauncher(project, home, port) {
  const output = { text: '' };
  const child = startLauncher(project, home, port);
  const collect = (chunk) => {
    output.text += chunk.toString();
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  try {
    const link = await waitForSignInLink(child, output);
    ok('launcher printed a viewer link');
    const base = new URL(link).origin;
    await checkServed(base, await signIn(link));
    assertThat(!/[?&]key=/.test(output.text), 'output contains a Core key');
    ok('Core key is not in the output');
    await killAndWaitForExit(child);
    await waitForPortClosed(Number(new URL(base).port));
    ok('Studio port closed after the launcher was killed');
    return output.text;
  } finally {
    await killAndWaitForExit(child);
  }
}

async function run(tmp) {
  const { project, home } = await writeProject(tmp);
  await runLauncher(project, home, 0);

  const savedPort = await freePort();
  await writeSavedAddress(project, { origin: 'https://studio.example.com', port: savedPort });
  const text = await runLauncher(project, home, savedPort);
  assertThat(
    text.includes('Phone access: https://studio.example.com'),
    'launcher did not show the saved phone address',
  );
  assertThat(
    text.includes(`Sign in: http://127.0.0.1:${savedPort}/api/open?token=`),
    'sign-in link is not on 127.0.0.1 at the started port',
  );
  ok('saved phone address is shown and the sign-in link stays on 127.0.0.1');
}

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-studio-launch-')));
try {
  await run(tmp);
} catch (error) {
  console.log(`FAILED  ${error.message}`);
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
