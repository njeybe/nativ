// Old command names: same handler, options and exit code as the new name, one stderr line and no stdout.
import { testHome } from './helpers/test-home.mjs';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Command } from 'commander';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (rel) => import(pathToFileURL(path.join(root, 'dist', rel)).href);
const { buildCli } = await load('commands/registry/build-cli.js');
const { ALL_RECORDS, ALL_GROUPS } = await load('commands/registry/index.js');
const { guarded } = await load('commands/registry/run.js');
const { run } = await load('index.js');

const temp = () => fs.mkdtempSync(path.join(testHome, 'deprecation-'));

// Runs fn in a folder with stdout and stderr captured; process.exit ends it with its status.
async function capture(fn, cwd) {
  const real = { cwd: process.cwd(), out: process.stdout.write, err: process.stderr.write, exit: process.exit };
  let stdout = '';
  let stderr = '';
  let code;
  process.chdir(cwd);
  process.stdout.write = (chunk) => { stdout += chunk; return true; };
  process.stderr.write = (chunk) => { stderr += chunk; return true; };
  process.exit = (status) => { throw Object.assign(new Error('exit'), { exitCode: status }); };
  process.exitCode = 0;
  try {
    await fn();
    code = process.exitCode;
  } catch (err) {
    if (err.exitCode === undefined) throw err;
    code = err.exitCode;
  } finally {
    process.chdir(real.cwd);
    process.stdout.write = real.out;
    process.stderr.write = real.err;
    process.exit = real.exit;
    process.exitCode = 0;
  }
  return { stdout, stderr, code: code ?? 0 };
}

// Each stubbed record logs its id and arguments instead of running its command.
function stub(record, calls) {
  const load = async () => (...args) => { calls.push({ id: record.id, args }); };
  const stubbed = { ...record, load };
  return record.id === 'run' ? guarded(stubbed) : stubbed;
}

// Parses argv through the real command tree, with every handler replaced by a logging stub.
async function invoke(args, cwd = temp()) {
  const calls = [];
  const program = new Command().exitOverride();
  buildCli(program, ALL_RECORDS.map((r) => (r.cli ? stub(r, calls) : r)), ALL_GROUPS);
  const result = await capture(() => program.parseAsync(['node', 'nativ', ...args]), cwd);
  return { ...result, calls };
}

const notice = (old, replacement) =>
  `nativ ${old} is deprecated and will be removed in the next major release. Use nativ ${replacement}.\n`;

// [old name, new name, arguments and options both spellings take]
const PAIRS = [
  ['tasks', 'task list', ['--json', '--status', 'pending']],
  ['task verify', 'verify', ['task-1', '--all']],
  ['runs replay', 'runs show', ['task-1', '--full', '--json']],
  ['worktree cleanup', 'worktree remove', ['task-1', '--force', '--json']],
  ['queue start', 'run', ['--concurrency', '3', '--engine', 'cli', '--detach']],
  ['queue status', 'run status', ['--json']],
  ['queue pause', 'run pause', ['--resume', '--after-step', '--json']],
  ['queue stop', 'run stop', ['--now']],
];

for (const [oldName, newName, extra] of PAIRS) {
  const folder = temp();
  const oldRun = await invoke([...oldName.split(' '), ...extra], folder);
  const newRun = await invoke([...newName.split(' '), ...extra], folder);
  assert.equal(oldRun.calls.length, 1, `${oldName} reaches one handler`);
  assert.deepEqual(oldRun.calls.map((c) => c.args), newRun.calls.map((c) => c.args), `${oldName} = ${newName}`);
  assert.equal(oldRun.code, 0, `${oldName} exit code`);
  assert.equal(newRun.code, oldRun.code, `${newName} exit code`);
  assert.equal(oldRun.stderr, notice(oldName, newName), `${oldName} prints its notice`);
  assert.equal(newRun.stderr, '', `${newName} prints no notice`);
  assert.equal(oldRun.stdout, newRun.stdout, `${oldName} stdout`);
  assert.equal(oldRun.stdout, '', `${oldName} prints nothing extra on stdout`);
}

// The alias is the only name typed for runs replay, so it alone triggers the notice.
const shown = await invoke(['runs', 'show', 'task-1']);
assert.equal(shown.stderr, '', 'runs show prints no notice');
const replayed = await invoke(['runs', 'replay', 'task-1']);
assert.equal(replayed.stderr, notice('runs replay', 'runs show'));
assert.deepEqual(replayed.calls.map((c) => c.id), ['runs.show']);

// The run shortcuts do not inherit the deprecation of the queue records they copy.
for (const id of ['run', 'run.status', 'run.pause', 'run.stop']) {
  const found = ALL_RECORDS.find((r) => r.id === id);
  assert.equal(found.cli.replacedBy, undefined, `${id} is not deprecated`);
}

// A folder named like a subcommand is a target; a mistyped name starts nothing.
const folder = temp();
fs.mkdirSync(path.join(folder, 'status'));
const asFolder = await invoke(['run', './status'], folder);
assert.deepEqual(asFolder.calls.map((c) => c.id), ['run']);
assert.equal(asFolder.calls[0].args[0], './status');
assert.equal(asFolder.code, 0);
const asSubcommand = await invoke(['run', 'status'], folder);
assert.deepEqual(asSubcommand.calls.map((c) => c.id), ['run.status']);
const missing = await invoke(['run', 'nosuchfolder'], folder);
assert.equal(missing.code, 1, 'a missing folder exits 1');
assert.equal(missing.calls.length, 0, 'a missing folder starts nothing');
assert.match(missing.stderr, /unknown command 'run nosuchfolder'/);

// Help: deprecated names stay listed with their replacement; new names are not marked.
const cliRun = (args, cwd = temp()) => capture(() => run(['node', 'nativ', ...args]), cwd);
const all = await cliRun(['--help-all']);
assert.equal(all.code, 0);
for (const text of [
  '(deprecated: use task list)', '(deprecated: use verify)', 'deprecated alias: runs replay',
  '(deprecated: use run)', '(deprecated: use run status)', '(deprecated: use run pause)',
  '(deprecated: use run stop)', 'deprecated alias: worktree cleanup',
]) assert.ok(all.stdout.includes(text), `--help-all shows ${text}`);
const advanced = await cliRun(['--help-advanced']);
assert.ok(advanced.stdout.includes('(deprecated: use run status)'), '--help-advanced shows deprecated names');
assert.doesNotMatch(all.stdout, /\(queue (start|status|pause|stop)/, 'run commands no longer name queue');
assert.ok(all.stdout.includes('nativ stop is for chat agents'), 'run stop keeps the chat agents remark');

// Help wraps at the terminal width, so compare with the line breaks collapsed.
const oneStart = await cliRun(['queue', 'start', '--help']);
const oneStartText = oneStart.stdout.replace(/\s+/g, ' ');
assert.ok(oneStartText.includes('(deprecated: use run)'), 'queue start help names its replacement');
const oneRemove = await cliRun(['worktree', 'remove', '--help']);
assert.ok(oneRemove.stdout.replace(/\s+/g, ' ').includes('discard its branch'), 'worktree remove discards its branch');

console.log('command deprecation matches (8 pairs, folders, help)');
