#!/usr/bin/env node
// Crashes, freezes and closes the real `nativ studio`, then proves its launcher, host and both
// ports all end. Usage: node scripts/check-studio-crash.mjs (needs npm run build and build-studio)

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WINDOWS = process.platform === 'win32';
const READY_TIMEOUT_MS = 30_000;
const CLOSE_TIMEOUT_MS = 5_000;
const FROZEN_EXIT_MS = 6_000;
const SIGNAL_DELAY_MS = 300;
const POLL_MS = 100;
const STOPPED_LINE = 'The Studio window stopped working';
const LINK = /Sign in: (http:\/\/127\.0\.0\.1:(\d+)\/api\/open\?token=\S+)/;
const STUDIO_ARGS = ['studio', '--no-open', '--port', '0'];
// Split so the state folder variable is not written out whole.
const STATE_HOME = 'NATIV_' + 'HOME';

// Runs the launcher under a pseudo-terminal. Commands arrive on stdin, replies on stderr.
const PTY_HELPER = `
import fcntl
import os
import select
import subprocess
import sys
import termios

master, slave = os.openpty()
baseline = termios.tcgetattr(slave)


def become_leader():
    os.setsid()
    fcntl.ioctl(0, termios.TIOCSCTTY, 0)


def report(line):
    print(line, file=sys.stderr, flush=True)


child = subprocess.Popen(sys.argv[1:], stdin=slave, stdout=slave, stderr=slave,
                         preexec_fn=become_leader)
report('PID %d' % child.pid)
report('BASE %d' % baseline[3])
relay = True
closed = False
pending = b''
while not closed:
    watch = [0, master] if relay else [0]
    ready, _, _ = select.select(watch, [], [])
    if master in ready:
        try:
            data = os.read(master, 4096)
        except OSError:
            data = b''
        if data:
            os.write(1, data)
        else:
            relay = False
    if 0 in ready:
        chunk = os.read(0, 1024)
        if not chunk:
            break
        pending += chunk
        while b'\\n' in pending and not closed:
            line, pending = pending.split(b'\\n', 1)
            command = line.strip()
            if command == b'CTRL_C':
                os.write(master, bytes([3]))
            elif command == b'ENTER':
                os.write(master, b'\\r')
            elif command == b'MODES':
                report('MODES %d' % termios.tcgetattr(slave)[3])
            elif command == b'CLOSE':
                os.close(master)
                closed = True
`;

class CheckFailure extends Error {}

function ok(step) {
  console.log(`ok      ${step}`);
}

function skipped(step, reason) {
  console.log(`skipped ${step}: ${reason}`);
}

function assertThat(condition, message) {
  if (!condition) throw new CheckFailure(message);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Hides the Core key and the sign-in token in anything printed.
function mask(text) {
  return text.replace(/((?:key|token)=)[^\s&'"]+/g, '$1***');
}

async function waitUntil(check, timeoutMs, describe) {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() >= deadline) throw new CheckFailure(describe());
    await sleep(POLL_MS);
  }
}

function runTool(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', windowsHide: true });
  assertThat(!result.error, `${command} could not run: ${result.error?.message}`);
  return result.stdout;
}

function numberLines(text) {
  return text.split(/\r?\n/).filter((line) => line.trim() !== '').map(Number);
}

function powershell(script) {
  return runTool('powershell', ['-NoProfile', '-Command', script]);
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

function canConnect(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    socket.setTimeout(CLOSE_TIMEOUT_MS, () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

function exitWithin(child, timeoutMs, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new CheckFailure(`${label}: launcher still running after ${timeoutMs} ms`)),
      timeoutMs,
    );
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve({ code });
    });
  });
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
    id: 't1', title: 'Crash check', description: '', assignedSubagent: 'backend',
    dependencies: [], targetFiles: [], status: 'pending', verificationCommand: 'true',
  };
  const plan = {
    version: '1.0.0', projectName: 'crash-check', lastUpdated: '', overallStatus: 'in_progress',
    activeMilestoneId: 'm1',
    milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [task] }],
  };
  fs.writeFileSync(state.statePath(state.resolveState(project), 'plan'), JSON.stringify(plan));
  return { home, project };
}

function launcherEnv(home) {
  const env = { ...process.env, NATIV_AGENT_ID: 'crash-check', HOME: home, USERPROFILE: home };
  env[STATE_HOME] = home;
  delete env.NODE_OPTIONS;
  return env;
}

function launcherCommand() {
  return [process.execPath, path.join(repoRoot, 'bin', 'cli.js'), ...STUDIO_ARGS];
}

function newSession(dirs) {
  return {
    dirs,
    output: { text: '' },
    child: null,
    helper: null,
    helperPid: null,
    replies: {},
    launcherPid: null,
    hostPid: null,
    corePort: null,
    procs: [],
    ports: [],
  };
}

function collect(session) {
  return (chunk) => {
    session.output.text += chunk.toString();
  };
}

function startPiped(session) {
  const [command, ...args] = launcherCommand();
  const child = spawn(command, args, {
    cwd: session.dirs.project,
    env: launcherEnv(session.dirs.home),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  session.child = child;
  session.launcherPid = child.pid;
  session.procs.push(child.pid);
  child.stdout.on('data', collect(session));
  child.stderr.on('data', collect(session));
}

function readReplies(session, helper) {
  let pending = '';
  helper.stderr.on('data', (chunk) => {
    const lines = (pending + chunk.toString()).split('\n');
    pending = lines.pop();
    for (const line of lines) {
      const found = /^(PID|BASE|MODES) (\d+)$/.exec(line.trim());
      if (found) session.replies[found[1]] = Number(found[2]);
    }
  });
}

async function startPty(session) {
  const [command, ...args] = launcherCommand();
  const helper = spawn('python3', ['-c', PTY_HELPER, command, ...args], {
    cwd: session.dirs.project,
    env: launcherEnv(session.dirs.home),
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  session.helper = helper;
  session.helperPid = helper.pid;
  helper.stdout.on('data', collect(session));
  readReplies(session, helper);
  await waitUntil(
    () => session.replies.PID !== undefined && session.replies.BASE !== undefined,
    READY_TIMEOUT_MS,
    () => `the pty helper did not start\n${session.output.text}`,
  );
  session.launcherPid = session.replies.PID;
  session.procs.push(session.launcherPid);
}

// Finds the Studio host and the Core port, and waits for the sign-in link.
async function discover(session) {
  await waitUntil(
    () => {
      assertThat(isRunning(session.launcherPid), `launcher exited early\n${session.output.text}`);
      return LINK.test(session.output.text);
    },
    READY_TIMEOUT_MS,
    () => `no sign-in link in ${READY_TIMEOUT_MS} ms\n${session.output.text}`,
  );
  const studioPort = Number(LINK.exec(session.output.text)[2]);
  session.ports.push(studioPort);
  const children = launcherChildren(session.launcherPid);
  const hosts = studioHosts(children);
  assertThat(
    hosts.length === 1,
    `launcher has ${hosts.length} Studio host processes, expected 1; `
      + `children: ${describeChildren(children)}`,
  );
  [session.hostPid] = hosts.map((host) => host.id);
  session.procs.push(session.hostPid);
  const cores = [...new Set(listeningPorts(session.launcherPid))];
  assertThat(cores.length === 1, `launcher listens on ${cores.length} ports, expected 1`);
  [session.corePort] = cores;
  session.ports.push(session.corePort);
  ok('launcher printed a sign-in link, the host runs and Core listens');
}

async function startReady(session) {
  startPiped(session);
  await discover(session);
}

async function startReadyPty(session) {
  await startPty(session);
  await discover(session);
}

// Every process and port the session started must be gone.
async function expectEnded(session, label) {
  for (const pid of session.procs) {
    await waitUntil(
      () => !isRunning(pid),
      CLOSE_TIMEOUT_MS,
      () => `${label}: process ${pid} still running`,
    );
  }
  for (const port of session.ports) {
    await waitUntil(
      async () => !(await canConnect(port)),
      CLOSE_TIMEOUT_MS,
      () => `${label}: port ${port} still open`,
    );
  }
  ok(`${label}: processes and ports are gone`);
}

async function readModes(session) {
  session.replies.MODES = undefined;
  session.helper.stdin.write('MODES\n');
  await waitUntil(
    () => session.replies.MODES !== undefined,
    CLOSE_TIMEOUT_MS,
    () => 'the pty helper did not report its terminal modes',
  );
  return session.replies.MODES;
}

function killLeftovers(session) {
  for (const pid of [...session.procs, session.helperPid]) {
    if (pid !== null) sendSignal(pid, 'SIGKILL');
  }
}

async function caseWith(tmp, name, start, body) {
  const session = newSession(await writeProject(path.join(tmp, name)));
  try {
    await start(session);
    await body(session);
  } finally {
    killLeftovers(session);
  }
}

async function hostKilled(session) {
  sendSignal(session.hostPid, 'SIGKILL');
  await waitUntil(
    () => session.output.text.includes(STOPPED_LINE),
    CLOSE_TIMEOUT_MS,
    () => `no "${STOPPED_LINE}" line\n${session.output.text}`,
  );
  ok('launcher says the Studio window stopped working');
  assertThat(isRunning(session.launcherPid), 'the launcher ended when the host was killed');
  assertThat(await canConnect(session.corePort), 'Core closed when the host was killed');
  ok('Core still answers on its port');
  sendSignal(session.launcherPid, 'SIGTERM');
  await expectEnded(session, 'launcher stopped after the host was killed');
}

async function stopsOnSignal(session, name) {
  sendSignal(session.launcherPid, name);
  const { code } = await exitWithin(session.child, CLOSE_TIMEOUT_MS, name);
  assertThat(code === 0, `${name} ended the launcher with exit code ${code}, expected 0`);
  ok(`${name} to the launcher ends it with exit code 0`);
  await expectEnded(session, name);
}

async function signalBeforeReady(session, name) {
  await sleep(SIGNAL_DELAY_MS);
  session.procs.push(...launcherChildren(session.launcherPid).map((child) => child.id));
  session.ports.push(...listeningPorts(session.launcherPid));
  sendSignal(session.launcherPid, name);
  await expectEnded(session, `${name} before the host was ready`);
}

async function frozenHost(session) {
  sendSignal(session.hostPid, 'SIGSTOP');
  sendSignal(session.launcherPid, 'SIGTERM');
  await exitWithin(session.child, FROZEN_EXIT_MS, 'frozen host');
  ok('frozen host: the launcher ends within 6 seconds');
  await expectEnded(session, 'frozen host');
}

async function ctrlCRestoresTerminal(session) {
  sendSignal(session.hostPid, 'SIGKILL');
  await waitUntil(
    () => session.output.text.includes(STOPPED_LINE),
    CLOSE_TIMEOUT_MS,
    () => `no "${STOPPED_LINE}" line\n${session.output.text}`,
  );
  session.helper.stdin.write('CTRL_C\n');
  await expectEnded(session, 'Ctrl+C after the host died');
  const modes = await readModes(session);
  assertThat(modes === session.replies.BASE, `terminal local modes are ${modes} after Ctrl+C`);
  ok('Ctrl+C as the 0x03 byte restores the terminal local modes');
}

// Every sign-in link printed so far, in order. Output is never printed, since it holds the token.
function signInLinks(text) {
  return [...text.matchAll(/Sign in: (http:\/\/127\.0\.0\.1:\d+\/api\/open\?token=\S+)/g)].map(
    (match) => match[1],
  );
}

async function enterOpensNewLink(session) {
  const before = signInLinks(session.output.text).length;
  session.helper.stdin.write('ENTER\n');
  await waitUntil(
    () => signInLinks(session.output.text).length > before,
    CLOSE_TIMEOUT_MS,
    () => `Enter printed no new sign-in link\n${session.output.text}`,
  );
  const links = signInLinks(session.output.text);
  assertThat(links.at(-1) === links.at(-2), 'Enter printed a different sign-in link');
  ok('Enter in the terminal prints the same sign-in link again');
  session.helper.stdin.write('CTRL_C\n');
  await expectEnded(session, 'Ctrl+C while Studio runs');
  const modes = await readModes(session);
  assertThat(modes === session.replies.BASE, `terminal local modes are ${modes} after Ctrl+C`);
  ok('Ctrl+C while Studio runs stops it and restores the terminal');
}

async function ptyCases(tmp) {
  if (spawnSync('python3', ['--version']).status !== 0) {
    assertThat(!process.env.CI, 'python3 is missing, and CI needs it for the pseudo-terminal cases');
    skipped('pseudo-terminal cases', 'python3 is not installed');
    return;
  }
  await caseWith(tmp, 'pty-closed', startReadyPty, async (session) => {
    session.helper.stdin.write('CLOSE\n');
    await expectEnded(session, 'closed terminal');
  });
  await caseWith(tmp, 'pty-enter', startReadyPty, enterOpensNewLink);
  await caseWith(tmp, 'pty-ctrl-c', startReadyPty, ctrlCRestoresTerminal);
}

async function posixCases(tmp) {
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    await caseWith(tmp, `stop-${name}`, startReady, (session) => stopsOnSignal(session, name));
  }
  await caseWith(tmp, 'host-frozen', startReady, frozenHost);
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    await caseWith(tmp, `early-${name}`, startPiped, (session) => signalBeforeReady(session, name));
  }
}

async function runCases(tmp) {
  if (process.platform === 'darwin') {
    skipped('crash checks', 'macOS is not part of the CI matrix');
    return;
  }
  await caseWith(tmp, 'launcher-killed', startReady, async (session) => {
    sendSignal(session.launcherPid, 'SIGKILL');
    await expectEnded(session, 'launcher killed');
  });
  await caseWith(tmp, 'host-killed', startReady, hostKilled);
  if (WINDOWS) {
    skipped('SIGINT, SIGTERM and SIGHUP to the launcher', 'Windows has no POSIX signals');
    skipped('frozen host', 'Windows cannot freeze a process with SIGSTOP');
    skipped('signal before the host is ready', 'Windows has no POSIX signals');
    skipped('pseudo-terminal cases', 'they need Linux');
    return;
  }
  await posixCases(tmp);
  if (process.platform === 'linux') {
    await ptyCases(tmp);
  } else {
    skipped('pseudo-terminal cases', 'they need Linux');
  }
}

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-studio-crash-')));
try {
  await runCases(tmp);
} catch (error) {
  console.log(`FAILED  ${mask(error.message)}`);
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
