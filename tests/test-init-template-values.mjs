// init fills its JSON templates with escaped values: quotes, backslashes and $& stay exact.
// Run with: npm run build && node tests/test-init-template-values.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fillJsonTemplate, initProject } from '../dist/tools/init.js';
import { detectProject, resolveState, statePath } from '../dist/modules/state/index.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-init-values-'));
const home = path.join(tmp, 'home');
process.env.NATIV_HOME = home;

const NAME = 'demo "quoted" \\back\\slash $& $\' $$';
const SCRIPT = 'node -e "console.log(\'a\\\\b $&\')"';
// Every special pattern of String.replace, next to JSON's quote and backslash.
const COMMAND = 'echo "a\\b" $& $\' $` $$ $1';

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

function freshRepo(name) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 't');
  const pkg = { name: NAME, scripts: { test: SCRIPT } };
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'first');
  return dir;
}

// A polyrepo folder with shell characters is left out of its command, so the plan keeps the placeholder.
// Windows forbids the quote and backslash in file names, so drop them there.
const SERVICE = process.platform === 'win32' ? "svc b $& $' $$" : 'svc "q" \\b $& $\' $$';

function polyRepo(name) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(path.join(dir, SERVICE), { recursive: true });
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(dir, SERVICE, 'go.mod'), 'module svc\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'first');
  return dir;
}

function initRepo(name, options) {
  const dir = freshRepo(name);
  const run = initProject(dir, { detectBinary: () => false, ...options });
  assert.equal(run.failed, false, `${name}: init failed: ${run.errors.join('\n')}`);
  return dir;
}

function readState(dir, name) {
  const file = statePath(resolveState(dir, { home }), name);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

try {
  const full = initRepo('full', {});
  const plan = readState(full, 'plan');
  assert.equal(plan.projectName, NAME, 'plan: project name changed');
  const task = plan.milestones[0].tasks.find((t) => t.id === 'task-01');
  assert.ok(task, 'plan: task-01 missing');
  assert.equal(task.verificationCommand, detectProject(full).verificationCommand);
  for (const name of ['dbSchema', 'apiContracts']) {
    assert.equal(readState(full, name).projectName, NAME, `${name}: project name changed`);
  }

  const lite = initRepo('lite', { lite: true });
  assert.equal(readState(lite, 'plan').projectName, NAME, 'lite plan: project name changed');

  const poly = polyRepo('poly');
  const placeholder = 'git diff --check';
  assert.equal(detectProject(poly).verificationCommand, placeholder, 'unsafe folder reached the command');
  const run = initProject(poly, { detectBinary: () => false });
  assert.equal(run.failed, false, `poly: init failed: ${run.errors.join('\n')}`);
  const polyTask = readState(poly, 'plan').milestones[0].tasks.find((t) => t.id === 'task-01');
  assert.equal(polyTask.verificationCommand, placeholder, 'poly plan: command changed');

  const template = '{ "verificationCommand": "{{VERIFICATION_COMMAND}}" }';
  const filled = JSON.parse(fillJsonTemplate(template, { VERIFICATION_COMMAND: COMMAND }));
  assert.equal(filled.verificationCommand, COMMAND, 'command changed');
  console.log('init template values: ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
