// Ordinary commands never listen on a port and never spawn anything Studio-related.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveState, statePath } from '../dist/modules/state/index.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-no-ui-')));
const home = path.join(tmp, 'home');
const project = path.join(tmp, 'project');
fs.mkdirSync(home);
fs.mkdirSync(project);
const logFile = path.join(tmp, 'calls.jsonl');
const preload = path.join(tmp, 'preload.mjs');

fs.writeFileSync(preload, `
import { appendFileSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
const require = createRequire(import.meta.url);
const cp = require('node:child_process');
const log = (kind, line) => appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ kind, line }) + '\\n');
for (const kind of ['spawn', 'execFile', 'fork', 'exec', 'spawnSync', 'execFileSync', 'execSync']) {
  const original = cp[kind];
  cp[kind] = function (first, ...rest) {
    const args = Array.isArray(rest[0]) ? rest[0] : [];
    log(kind, [String(first), ...args.map(String)].join(' '));
    return original.call(this, first, ...rest);
  };
}
syncBuiltinESMExports();
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  log('listen', args.map((a) => typeof a).join(','));
  return listen.apply(this, args);
};
`);

const task = {
  id: 't1', title: 't1', description: '', assignedSubagent: 'backend', dependencies: [],
  targetFiles: [], status: 'pending', verificationCommand: 'true',
};
const plan = {
  version: '1.0.0', projectName: 'q', lastUpdated: '', overallStatus: 'in_progress',
  activeMilestoneId: 'm1',
  milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [task] }],
};
const COMMANDS = [['--version'], ['--help'], ['status'], ['task', 'list'], ['task', 'next', '--json']];
const STUDIO = /studio\/|vite|storybook|host\/start/;
const env = { ...process.env, NATIV_AGENT_ID: 'no-studio' };
env['NATIV_' + 'HOME'] = home;
delete env.NODE_OPTIONS;

function readCalls() {
  if (!fs.existsSync(logFile)) return [];
  return fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

try {
  process.env['NATIV_' + 'HOME'] = home;
  fs.mkdirSync(path.join(project, '.ai'));
  fs.writeFileSync(statePath(resolveState(project), 'plan'), JSON.stringify(plan));

  for (const command of COMMANDS) {
    fs.rmSync(logFile, { force: true });
    const args = ['--import', pathToFileURL(preload).href, path.join(repo, 'bin', 'cli.js'), ...command];
    const result = spawnSync(process.execPath, args, { cwd: project, env, encoding: 'utf8' });
    const label = command.join(' ');
    assert.equal(result.error, undefined, `${label} starts`);
    const calls = readCalls();
    assert.deepEqual(calls.filter((c) => c.kind === 'listen'), [], `${label} must not listen`);
    assert.deepEqual(calls.filter((c) => STUDIO.test(c.line)), [], `${label} must not spawn Studio`);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log('  ok cli-no-studio');
