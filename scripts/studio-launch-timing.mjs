#!/usr/bin/env node
// Times the real `nativ studio` start, snapshots, memory, stop and Core routes. Measures only.
// Usage: node scripts/studio-launch-timing.mjs [--runs <n>] [--out <file>]

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(repoRoot, 'bin', 'cli.js');
const WINDOWS = process.platform === 'win32';
const DEFAULT_RUNS = 5;
const READY_TIMEOUT_MS = 30_000;
const STOP_TIMEOUT_MS = 30_000;
const MEMORY_DELAY_MS = 5_000;
const POLL_MS = 50;
const LINK = /Sign in: (http:\/\/127\.0\.0\.1:\d+\/api\/open\?token=\S+)/;
const STUDIO_ARGS = ['studio', '--no-open', '--port', '0'];
const CONTRACT_FILE = path.join(repoRoot, 'studio', 'src', 'live', 'contract.ts');
const STOP_HOW = WINDOWS ? 'hard kill' : 'SIGTERM';
// In the order the Studio snapshot calls them (studio/host/core.ts).
const ROUTES = [
  ['version', 'version'],
  ['tasks', 'tasks'],
  ['activity', 'activity?windowMinutes=60&limit=300'],
  ['attention', 'attention'],
  ['escalations', 'escalations?status=pending_review'],
  ['planChanges', 'plan-changes?status=all'],
  ['learnings', 'learnings'],
  ['settings', 'settings?check=0'],
  ['queue', 'queue'],
  ['providers', 'providers'],
];
// The snapshot reads these in the background, so they are not waited for.
const BACKGROUND_ROUTES = new Set(['providers']);
const METRICS = [
  ['start to sign-in link (ms)', 'startToLinkMs'],
  ['first snapshot (ms)', 'firstSnapshotMs'],
  ['second snapshot (ms)', 'secondSnapshotMs'],
  ['launcher resident memory (bytes)', 'launcherResidentBytes'],
  ['host resident memory (bytes)', 'hostResidentBytes'],
  [`stop to both gone (ms, ${STOP_HOW})`, 'stopMs'],
];
// Split so the state folder variable is not written out whole.
const STATE_HOME = 'NATIV_' + 'HOME';

class CheckFailure extends Error {}

function assertThat(condition, message) {
  if (!condition) throw new CheckFailure(message);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Read as text: this script runs without a loader, so the TypeScript file cannot be imported.
function readStudioClient() {
  const source = fs.readFileSync(CONTRACT_FILE, 'utf8');
  const found = /export const STUDIO_CLIENT = (\d+)\b/.exec(source);
  assertThat(found, `STUDIO_CLIENT not found in ${CONTRACT_FILE}`);
  return found[1];
}

// Hides the Core key and the sign-in token in anything printed.
function mask(text) {
  return text.replace(/((?:key|token)=)[^\s&'"]+/g, '$1***');
}

const round = (n) => Math.round(n * 10) / 10;

export function summarize(values) {
  const known = values.filter((value) => typeof value === 'number');
  if (known.length === 0) return null;
  const sorted = [...known].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return { median: round(median), min: round(sorted[0]), max: round(sorted.at(-1)) };
}

export function parseArgs(argv) {
  const opts = { runs: DEFAULT_RUNS, out: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--runs') opts.runs = Number(argv[++i]);
    else if (arg === '--out') opts.out = path.resolve(argv[++i] ?? '');
    else throw new Error(`Unknown flag ${arg}`);
  }
  if (!Number.isInteger(opts.runs) || opts.runs < 1) {
    throw new Error('--runs needs a whole number of at least 1');
  }
  return opts;
}

function runTool(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', windowsHide: true });
  assertThat(!result.error, `${command} could not run: ${result.error?.message}`);
  return result.stdout;
}

function powershell(script) {
  return runTool('powershell', ['-NoProfile', '-Command', script]);
}

function numberLines(text) {
  return text.split(/\r?\n/).filter((line) => line.trim() !== '').map(Number);
}

// Windows can add helpers such as conhost.exe under the launcher, so the command line decides.
// The command line is matched in PowerShell and never returned.
function windowsChildren(pid) {
  const script = `Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid}" | `
    + `ForEach-Object { '{0} {1} {2}' -f $_.ProcessId, $_.Name, ($_.CommandLine -like '*host.mjs*') }`;
  return powershell(script)
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const [id, name, isHost] = line.trim().split(/\s+/);
      return { id: Number(id), name, isHost: isHost === 'True' };
    });
}

// The command line is read here only to match host.mjs; it is never printed.
function linuxChildren(pid) {
  return runTool('ps', ['-A', '-o', 'pid=,ppid=,comm=,args='])
    .split('\n')
    .map((row) => /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(row))
    .filter((found) => found !== null && Number(found[2]) === pid)
    .map((found) => ({
      id: Number(found[1]),
      name: found[3],
      isHost: found[4].includes('host.mjs'),
    }));
}

// Every child of the launcher, with its process name and id, and whether it runs the host.
function launcherChildren(pid) {
  return WINDOWS ? windowsChildren(pid) : linuxChildren(pid);
}

// The Studio host is the one launcher child whose command line names host.mjs.
function studioHosts(children) {
  return children.filter((child) => child.isHost);
}

function describeChildren(children) {
  if (children.length === 0) return 'none';
  return children.map((child) => `${child.name} ${child.id}`).join(', ');
}

// The Core port belongs to the launcher; the Studio port belongs to the host.
function listeningPorts(pid) {
  if (WINDOWS) {
    return numberLines(powershell(
      `Get-NetTCPConnection -State Listen -OwningProcess ${pid} | ForEach-Object { $_.LocalPort }`,
    ));
  }
  return runTool('ss', ['-H', '-ltnp'])
    .split('\n')
    .filter((line) => line.includes(`pid=${pid},`))
    .map((line) => Number(line.trim().split(/\s+/)[3].split(':').pop()));
}

function windowsProcessExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

// A zombie has exited already, so it counts as gone.
function isRunning(pid) {
  if (WINDOWS) return windowsProcessExists(pid);
  const state = runTool('ps', ['-o', 'stat=', '-p', String(pid)]).trim();
  return state !== '' && !state.startsWith('Z');
}

function sendSignal(pid, name) {
  try {
    process.kill(pid, name);
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

// Resident set size in bytes; null when the process is already gone.
function residentBytes(pid) {
  if (WINDOWS) return toNumber(powershell(`(Get-Process -Id ${pid}).WorkingSet64`));
  const kilobytes = toNumber(runTool('ps', ['-o', 'rss=', '-p', String(pid)]));
  return kilobytes === null ? null : kilobytes * 1024;
}

function toNumber(text) {
  const value = text.trim();
  return value === '' ? null : Number(value);
}

async function writeProject(dir) {
  const home = path.join(dir, 'home');
  const project = path.join(dir, 'project');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(path.join(project, '.ai'), { recursive: true });
  const init = spawnSync('git', ['init', '-q'], { cwd: project, encoding: 'utf8' });
  assertThat(init.status === 0, 'git init failed');
  process.env[STATE_HOME] = home;
  const stateUrl = pathToFileURL(path.join(repoRoot, 'dist', 'modules', 'state', 'index.js'));
  const state = await import(stateUrl.href);
  const task = {
    id: 't1', title: 'Timing check', description: '', assignedSubagent: 'backend',
    dependencies: [], targetFiles: [], status: 'pending', verificationCommand: 'true',
  };
  const plan = {
    version: '1.0.0', projectName: 'timing-check', lastUpdated: '', overallStatus: 'in_progress',
    activeMilestoneId: 'm1',
    milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [task] }],
  };
  fs.writeFileSync(state.statePath(state.resolveState(project), 'plan'), JSON.stringify(plan));
  return { home, project };
}

function launchStudio(project, home) {
  const env = { ...process.env, NATIV_AGENT_ID: 'launch-timing', HOME: home, USERPROFILE: home };
  env[STATE_HOME] = home;
  delete env.NODE_OPTIONS;
  const child = spawn(process.execPath, [CLI, ...STUDIO_ARGS], {
    cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  const session = { child, pid: child.pid, text: '', hostPid: null, corePort: null };
  const collect = (chunk) => {
    session.text += chunk.toString();
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  return session;
}

// Resolves on the first sign-in link. The output is never printed, since it holds the token.
function waitForLink(session) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new CheckFailure(`no sign-in link in ${READY_TIMEOUT_MS} ms`)),
      READY_TIMEOUT_MS,
    );
    session.child.stdout.on('data', () => {
      const found = LINK.exec(session.text);
      if (!found) return;
      clearTimeout(timer);
      resolve(found[1]);
    });
    session.child.once('exit', () => {
      clearTimeout(timer);
      reject(new CheckFailure('launcher exited before the sign-in link'));
    });
  });
}

function discover(session) {
  const children = launcherChildren(session.pid);
  const hosts = studioHosts(children);
  assertThat(
    hosts.length === 1,
    `launcher has ${hosts.length} Studio host processes, expected 1; `
      + `children: ${describeChildren(children)}`,
  );
  const cores = [...new Set(listeningPorts(session.pid))];
  assertThat(cores.length === 1, `launcher listens on ${cores.length} ports, expected 1`);
  [session.hostPid] = hosts.map((host) => host.id);
  [session.corePort] = cores;
}

async function signIn(link) {
  const response = await fetch(link, { redirect: 'manual' });
  assertThat(response.status === 303, `sign-in link answered ${response.status}, expected 303`);
  const cookie = (response.headers.get('set-cookie') ?? '').split(';')[0];
  assertThat(cookie.includes('='), 'sign-in link set no cookie');
  return cookie;
}

async function timedSnapshot(origin, cookie) {
  // The host refuses snapshots from clients older than STUDIO_CLIENT in contract.ts.
  const headers = { 'x-studio': '1', 'x-studio-client': readStudioClient(), cookie };
  const t0 = performance.now();
  const response = await fetch(`${origin}/api/snapshot`, { headers });
  await response.arrayBuffer();
  const ms = performance.now() - t0;
  assertThat(response.status === 200, `GET /api/snapshot answered ${response.status}`);
  return ms;
}

async function timedCore(origin, route) {
  const t0 = performance.now();
  const response = await fetch(`${origin}/api/pipeline/${route}`);
  await response.arrayBuffer();
  return { ms: performance.now() - t0, status: response.status };
}

async function waitUntilGone(pids) {
  const deadline = Date.now() + STOP_TIMEOUT_MS;
  while (pids.some((pid) => isRunning(pid))) {
    if (Date.now() >= deadline) return false;
    await sleep(POLL_MS);
  }
  return true;
}

// A window that never closes is recorded as null, not as a failure.
async function stopLauncher(session) {
  const t0 = performance.now();
  sendSignal(session.pid, WINDOWS ? 'SIGKILL' : 'SIGTERM');
  const gone = await waitUntilGone([session.pid, session.hostPid]);
  return gone ? round(performance.now() - t0) : null;
}

function killLeftovers(session) {
  for (const pid of [session.pid, session.hostPid]) {
    if (pid) sendSignal(pid, 'SIGKILL');
  }
}

async function timeStartup(base) {
  const { home, project } = await writeProject(base);
  const t0 = performance.now();
  const session = launchStudio(project, home);
  try {
    const link = await waitForLink(session);
    const startToLinkMs = performance.now() - t0;
    discover(session);
    const origin = new URL(link).origin;
    const cookie = await signIn(link);
    const firstSnapshotMs = await timedSnapshot(origin, cookie);
    const firstDone = performance.now();
    const secondSnapshotMs = await timedSnapshot(origin, cookie);
    await sleep(Math.max(0, firstDone + MEMORY_DELAY_MS - performance.now()));
    const launcherResidentBytes = residentBytes(session.pid);
    const hostResidentBytes = residentBytes(session.hostPid);
    const stopMs = await stopLauncher(session);
    return {
      startToLinkMs, firstSnapshotMs, secondSnapshotMs,
      launcherResidentBytes, hostResidentBytes, stopMs,
    };
  } finally {
    killLeftovers(session);
  }
}

// A separate cold start, so each route is the first call after the launcher starts.
async function timeRoutes(base) {
  const { home, project } = await writeProject(base);
  const session = launchStudio(project, home);
  try {
    await waitForLink(session);
    discover(session);
    const origin = `http://127.0.0.1:${session.corePort}`;
    const routes = {};
    for (const [name, route] of ROUTES) {
      const { ms, status } = await timedCore(origin, route);
      routes[name] = ms;
      if (status !== 200) console.log(`warn    ${name} answered ${status}, timing kept`);
    }
    await stopLauncher(session);
    return routes;
  } finally {
    killLeftovers(session);
  }
}

async function measureRun(tmp, index) {
  const startup = await timeStartup(path.join(tmp, `start-${index}`));
  const routes = await timeRoutes(path.join(tmp, `routes-${index}`));
  return { ...startup, routes };
}

function slowestRoute(routes) {
  const names = Object.keys(routes).filter((name) => !BACKGROUND_ROUTES.has(name));
  return names.reduce((worst, name) => (routes[name].median > routes[worst].median ? name : worst));
}

export function buildReport(runs) {
  const metrics = {};
  for (const [, key] of METRICS) metrics[key] = summarize(runs.map((run) => run[key]));
  const routes = {};
  for (const [name] of ROUTES) routes[name] = summarize(runs.map((run) => run.routes[name]));
  return { metrics, routes, slowestRoute: slowestRoute(routes) };
}

const cell = (stat, field) => stat?.[field] ?? 'n/a';

function renderTable(title, rows) {
  const lines = [`| ${title} | Median | Min | Max |`, '| --- | --- | --- | --- |'];
  for (const [label, stat] of rows) {
    const values = ['median', 'min', 'max'].map((field) => cell(stat, field));
    lines.push(`| ${label} | ${values.join(' | ')} |`);
  }
  return lines.join('\n');
}

function routeLabel(name) {
  return BACKGROUND_ROUTES.has(name) ? `${name} (read in background)` : name;
}

function printReport(report) {
  const metricRows = METRICS.map(([label, key]) => [label, report.metrics[key]]);
  const routeRows = Object.entries(report.routes).map(([name, stat]) => [routeLabel(name), stat]);
  console.log(renderTable('Measure', metricRows));
  console.log('');
  console.log(renderTable('Core route, first snapshot calls', routeRows));
  console.log(`Slowest route: ${report.slowestRoute}`);
  console.log('Timings are measured only; a slow result does not fail this check.');
}

function git(...args) {
  const result = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout.trim();
}

function collectEnv() {
  const cpus = os.cpus();
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  return {
    platform: os.platform(), release: os.release(), cpuModel: cpus[0]?.model ?? 'unknown',
    cpuCount: cpus.length, totalMemoryBytes: os.totalmem(), node: process.version,
    gitHead: git('rev-parse', 'HEAD'), packageVersion: pkg.version,
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-studio-timing-')));
  try {
    const runs = [];
    for (let i = 0; i < opts.runs; i += 1) runs.push(await measureRun(tmp, i));
    const report = {
      generatedAt: new Date().toISOString(), env: collectEnv(), runs: opts.runs,
      stop: STOP_HOW, ...buildReport(runs),
    };
    printReport(report);
    if (opts.out) {
      fs.mkdirSync(path.dirname(opts.out), { recursive: true });
      fs.writeFileSync(opts.out, `${JSON.stringify(report, null, 2)}\n`);
      console.log(`Wrote ${opts.out}`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.log(`FAILED  ${mask(error.message)}`);
    process.exitCode = 1;
  });
}
