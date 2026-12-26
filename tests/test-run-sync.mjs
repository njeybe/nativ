// Sync command helper: a run that exited is a success even when the sandbox reports EPERM after it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { execText, homeBlockedMessage, runSync } from '../dist/modules/state/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWED_FILE = 'src/modules/state/run-sync.ts';
const FORBIDDEN_CALLS = new Set(['execSync', 'execFileSync']);

function calleeName(expression) {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  return undefined;
}

function lineOf(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

function enclosingScope(node) {
  let current = node.parent;
  while (!ts.isSourceFile(current) && !ts.isFunctionLike(current)) current = current.parent;
  return current;
}

// The name a spawnSync result is stored under, or undefined when it is used inline.
function resultBinding(call) {
  const parent = call.parent;
  if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  return undefined;
}

function readsErrorOf(scope, name) {
  let found = false;
  const visit = (node) => {
    if (found) return;
    if (ts.isPropertyAccessExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === name
      && node.name.text === 'error') {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(scope);
  return found;
}

function spawnErrorViolation(call) {
  const inlineError = ts.isPropertyAccessExpression(call.parent) && call.parent.name.text === 'error';
  if (inlineError) return true;
  const name = resultBinding(call);
  if (!name) return false;
  return readsErrorOf(enclosingScope(call), name);
}

// Finds execSync and execFileSync calls, and spawnSync calls whose result.error is read.
function findSyncViolations(file, text) {
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const violations = [];
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const name = calleeName(node.expression);
      if (FORBIDDEN_CALLS.has(name)) {
        violations.push(`${file}:${lineOf(sourceFile, node)} ${name}() is not allowed here, use execText`);
      }
      if (name === 'spawnSync' && spawnErrorViolation(node)) {
        violations.push(`${file}:${lineOf(sourceFile, node)} spawnSync result.error is read, use runSync`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}

function trackedSourceFiles() {
  const listed = execFileSync('git', ['ls-files', '-z', '--', 'src'], { cwd: ROOT, encoding: 'utf8' });
  return listed.split('\0').filter((file) => file.endsWith('.ts') && file !== ALLOWED_FILE);
}

// The detector itself: a real call is flagged with its line, comments and strings are not.
{
  const sample = [
    '// execSync(cmd) in a comment',
    'const text = "execFileSync(cmd)";',
    'const pattern = /spawnSync\\(/;',
    'const out = execSync("git status");',
  ].join('\n');
  assert.deepEqual(findSyncViolations('sample.ts', sample), [
    'sample.ts:4 execSync() is not allowed here, use execText',
  ]);
  const errorRead = 'const res = spawnSync("git", []);\nif (res.error) throw res.error;';
  assert.deepEqual(findSyncViolations('sample.ts', errorRead), [
    'sample.ts:1 spawnSync result.error is read, use runSync',
  ]);
  const statusOnly = 'const res = spawnSync("git", []);\nif (res.status !== 0) process.exit(1);';
  assert.deepEqual(findSyncViolations('sample.ts', statusOnly), []);
}

// Every tracked src file outside run-sync.ts must keep to execText and runSync.
{
  const files = trackedSourceFiles();
  assert.ok(files.length > 0, 'no tracked src files found');
  const violations = files.flatMap((file) => {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    return findSyncViolations(file, text);
  });
  assert.equal(violations.length, 0, violations.join('\n'));
}

const eperm = Object.assign(new Error('spawnSync git EPERM'), { code: 'EPERM' });
const timeout = Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' });

function fakeSpawn(result) {
  const calls = [];
  const spawn = (file, args, options) => {
    calls.push({ file, args, options });
    return { pid: 1, output: [], signal: null, ...result };
  };
  return { spawn, calls };
}

// Status 0 with an EPERM error is a success and keeps its full output.
{
  const { spawn } = fakeSpawn({ status: 0, stdout: 'full output\n', stderr: '', error: eperm });
  assert.equal(execText('git', ['status'], {}, spawn), 'full output\n');
  assert.equal(runSync('git', ['status'], {}, spawn).error, undefined);
}

// Status null with an EPERM error is blocked by the sandbox, and the message says so.
{
  const { spawn } = fakeSpawn({ status: null, stdout: '', stderr: '', error: eperm });
  assert.throws(() => execText('git', ['status'], {}, spawn), (err) => {
    assert.match(err.message, /"git status"/);
    assert.match(err.message, /sandbox/);
    assert.match(err.message, /allow/);
    return true;
  });
}

// Status null with a timeout error keeps the original error.
{
  const { spawn } = fakeSpawn({ status: null, stdout: '', stderr: '', error: timeout });
  assert.throws(() => execText('git', ['log'], {}, spawn), (err) => err === timeout);
}

// Status null with no error (killed by a signal) stays a failure.
{
  const { spawn } = fakeSpawn({ status: null, stdout: '', stderr: '', signal: 'SIGKILL' });
  assert.throws(() => execText('git', ['log'], {}, spawn), /without an exit status/);
}

// A non-zero status throws with the status and stderr.
{
  const { spawn } = fakeSpawn({ status: 128, stdout: '', stderr: 'fatal: not a repo\n' });
  assert.throws(() => execText('git', ['status'], {}, spawn), (err) => {
    assert.equal(err.status, 128);
    assert.equal(err.stderr, 'fatal: not a repo\n');
    assert.match(err.message, /fatal: not a repo/);
    return true;
  });
}

// Options reach the spawn function with utf8 encoding, and cwd is kept.
{
  const { spawn, calls } = fakeSpawn({ status: 0, stdout: 'ok', stderr: '' });
  assert.equal(execText('git', ['rev-parse'], { cwd: '/repo' }, spawn), 'ok');
  assert.equal(calls[0].file, 'git');
  assert.deepEqual(calls[0].args, ['rev-parse']);
  assert.equal(calls[0].options.encoding, 'utf8');
  assert.equal(calls[0].options.cwd, '/repo');
}

// Real child processes: an ignored or inherited stream has no output, so it is treated as empty.
{
  assert.equal(execText(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' }), '');
  assert.equal(execText(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'inherit' }), '');
  assert.equal(
    execText(process.execPath, ['-e', 'console.log("out")'], { stdio: ['ignore', 'pipe', 'ignore'] }),
    'out\n',
  );
}

// Real child processes: a failed run throws CommandError with its status, and an ignored stderr is empty.
{
  assert.throws(
    () => execText(process.execPath, ['-e', 'process.exit(3)'], { stdio: 'ignore' }),
    (err) => err.name === 'CommandError' && err.status === 3 && err.stderr === '',
  );
  assert.throws(
    () => execText(
      process.execPath,
      ['-e', 'console.error("boom"); process.exit(2)'],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    ),
    (err) => err.name === 'CommandError' && err.status === 2 && err.stderr === '',
  );
}

// runSync with encoding utf8 returns string output from a real child process.
{
  const result = runSync(process.execPath, ['-e', 'console.log("text")'], { encoding: 'utf8' });
  assert.equal(typeof result.stdout, 'string');
  assert.equal(result.stdout, 'text\n');
}

// A sandbox refusal inside the home gives three plain lines; a made-up error and an injected home, no real permissions.
{
  const home = path.resolve('nativ-home-under-test');
  const inside = path.join(home, 'check.lock');
  const readOnly = Object.assign(new Error('EROFS: read-only file system'), { code: 'EROFS', path: inside });
  const message = homeBlockedMessage(readOnly, home);
  assert.equal(message.split('\n').length, 3);
  assert.match(message, /check\.lock/);
  assert.match(message, /sandbox/);
  assert.match(message, /nativ_task_complete/);
  assert.doesNotMatch(message, /\n\s+at /);
  assert.equal(message.includes(home), false);
}

// Other codes, paths outside the home and non-error values keep today's behaviour.
{
  const home = path.resolve('nativ-home-under-test');
  const outside = path.resolve('elsewhere', 'file.txt');
  const sibling = path.resolve('nativ-home-under-test-other', 'file.txt');
  const noCode = Object.assign(new Error('no code'), { path: path.join(home, 'x') });
  assert.equal(homeBlockedMessage(Object.assign(new Error('x'), { code: 'EROFS', path: outside }), home), null);
  assert.equal(homeBlockedMessage(Object.assign(new Error('x'), { code: 'EROFS', path: sibling }), home), null);
  const missing = Object.assign(new Error('x'), { code: 'ENOENT', path: path.join(home, 'x') });
  assert.equal(homeBlockedMessage(missing, home), null);
  assert.equal(homeBlockedMessage(noCode, home), null);
  assert.equal(homeBlockedMessage('EROFS', home), null);
  assert.equal(homeBlockedMessage(null, home), null);
}

console.log('test-run-sync: all assertions passed');
