import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createProgram } from '../dist/index.js';
import { runSetup } from '../dist/commands/setup.js';
import { loadEnforcementMode } from '../dist/core/enforcement.js';

// External state needs a git folder and a nativ home that is not the real one
process.env.NATIV_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-cliopt-home-'));
const tmp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-cliopt-'));
  spawnSync('git', ['init', '-q'], { cwd: dir });
  return dir;
};
const has = (root, rel) => fs.existsSync(path.join(root, rel));
const quiet = async (fn) => {
  const log = console.log;
  console.log = () => {};
  try { return await fn(); } finally { console.log = log; }
};
const parse = (...args) => quiet(() => createProgram().parseAsync(['node', 'nativ', ...args]));
// Captures what fn prints to stdout and stderr, so a test can read a refusal
const printed = async (fn) => {
  const real = { log: console.log, error: console.error };
  const out = [];
  const errs = [];
  console.log = (...args) => out.push(args.join(' '));
  console.error = (...args) => errs.push(args.join(' '));
  try { await fn(); } finally { Object.assign(console, real); }
  return { out: out.join('\n'), err: errs.join('\n') };
};
// Runs fn as an agent (NATIV_ROLE set), or as the owner if role is null, then restores it
const asRole = async (role, fn) => {
  const saved = process.env.NATIV_ROLE;
  if (role) process.env.NATIV_ROLE = role;
  else delete process.env.NATIV_ROLE;
  try { return await fn(); } finally {
    if (saved === undefined) delete process.env.NATIV_ROLE;
    else process.env.NATIV_ROLE = saved;
  }
};

for (const name of ['init', 'update']) {
  const cmd = createProgram().commands.find((c) => c.name() === name);
  assert.ok(cmd.options.some((o) => o.long === '--cli'), `${name} has --cli`);
}

const root = tmp();
await parse('init', root, '--cli', 'gemini', '--cli', 'codex');
assert.ok(has(root, '.gemini/settings.json'));
assert.ok(has(root, '.codex/hooks.json'));

const upd = tmp();
await parse('init', upd);
await parse('update', upd, '--cli', 'gemini');
assert.ok(has(upd, '.gemini/settings.json'));

const cl = tmp();
await parse('init', cl, '--cli', 'claude');
assert.ok(!has(cl, '.claude/settings.json'), 'claude is delivered by the plugin, not project files');

const bad = tmp();
await assert.rejects(parse('init', bad, '--cli', 'nope'), /Unknown --cli nope.*gemini, codex, antigravity/);
// off is refused and the message names the allowed values
const offRoot = tmp();
const err = console.error;
const errors = [];
console.error = (m) => errors.push(String(m));
const prevExit = process.exitCode;
await parse('setup', offRoot, '--enforcement', 'off');
console.error = err;
process.exitCode = prevExit;
assert.ok(errors.some((m) => /warn, block/.test(m) && !/off/.test(m)), 'off is refused');

// warn and block are accepted
for (const mode of ['warn', 'block']) {
  const dir = tmp();
  const before = process.exitCode;
  await parse('setup', dir, '--enforcement', mode, '--dry-run');
  assert.equal(process.exitCode, before, `${mode} accepted`);
}
// Lowering a blocking project to warn is owner-only: an agent is refused and the mode stays block
const guarded = tmp();
await parse('setup', guarded, '--enforcement', 'block');
const exitBefore = process.exitCode;
const refusal = await asRole('worker', () => printed(() => createProgram().parseAsync(
  ['node', 'nativ', 'setup', guarded, '--enforcement', 'warn', '--json'],
)));
const report = JSON.parse(refusal.out);
assert.equal(process.exitCode, 1, 'the refused command fails');
process.exitCode = exitBefore;
assert.equal(report.ok, false, 'the refusal is reported as JSON');
assert.match(report.error, /owner/, 'the refusal says why');
assert.match(refusal.err, /owner/, 'the terminal message says why too');
assert.equal(loadEnforcementMode(guarded), 'block', 'an agent cannot lower block');

// Setting block, a dry run and a first setup of a new project stay free for an agent
await asRole('worker', () => parse('setup', guarded, '--enforcement', 'block'));
await asRole('worker', () => parse('setup', guarded, '--enforcement', 'warn', '--dry-run'));
assert.equal(process.exitCode, exitBefore, 'setting block and a dry run are not refused');
assert.equal(loadEnforcementMode(guarded), 'block', 'a dry run changes nothing');
const fresh = tmp();
await asRole('worker', () => parse('setup', fresh, '--enforcement', 'warn'));
assert.equal(loadEnforcementMode(fresh), 'warn', 'a first setup of a new project works as before');

// The owner lowers it from a terminal; interactive stands in for that terminal.
// quiet skips the terminal-only offer of user-level deny rules.
const owner = { enforcement: 'warn', interactive: true, quiet: true };
await asRole(null, () => runSetup(guarded, owner));
assert.equal(loadEnforcementMode(guarded), 'warn', 'the owner can lower block');
console.log('setup cli options ok');
