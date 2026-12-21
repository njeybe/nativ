import { testHome } from './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { runCheckRules } from '../dist/commands/check-rules.js';
import { acceptFindings, runProjectRules } from '../dist/core/rules/run-rules.js';

const root = fs.mkdtempSync(path.join(testHome, 'rules-'));
const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
git('init');
git('config', 'user.name', 'Owner');
git('config', 'user.email', 'owner@example.invalid');
git('commit', '--allow-empty', '-m', 'Initial');
for (const dir of ['.ai', '.nativ', 'src', 'lib']) fs.mkdirSync(path.join(root, dir));
const baseline = path.join(root, '.nativ/rules-baseline.json');
const read = () => JSON.parse(fs.readFileSync(baseline, 'utf8')).entries;
const configure = (rules) => fs.writeFileSync(path.join(root, '.nativ/config.json'), JSON.stringify({ rules }));
const rule = {
  id: 'TEST-001', mode: 'block', check: 'imports', files: ['src/', 'lib/'],
  forbid: ['pg'], reason: 'Only models may import pg.', fix: 'Use the model.',
};
const warn = { ...rule, id: 'TEST-002', mode: 'warn' };
const code = "import { Pool } from 'pg';";
const file = path.join(root, 'src/a.ts');
fs.writeFileSync(file, code);
fs.writeFileSync(path.join(root, 'lib/b.ts'), code);

async function run(options = {}, answer, dir = root) {
  const before = [process.stdin.isTTY, process.stdout.isTTY, console.log, console.error,
    process.exitCode, readline.createInterface];
  const out = [];
  const errors = [];
  const questions = [];
  try {
    process.stdin.isTTY = process.stdout.isTTY = answer !== undefined;
    process.exitCode = 0;
    console.log = (line) => out.push(line);
    console.error = (line) => errors.push(line);
    readline.createInterface = () => ({
      question: async (prompt) => {
        questions.push(prompt);
        return answer;
      },
      close() {},
    });
    await runCheckRules(dir, options);
    return { text: out.join('\n'), errors: errors.join('\n'), questions, status: process.exitCode };
  } finally {
    [process.stdin.isTTY, process.stdout.isTTY, console.log, console.error,
      process.exitCode, readline.createInterface] = before;
  }
}

assert.match((await run()).text, /No project rules are on.*config.json/);
assert.deepEqual(JSON.parse((await run({ json: true })).text), { rules: [], findings: [], stale: [], notes: [] });
configure([{}]);
assert.equal((await run()).status, 1);
configure([rule, warn]);
const all = await run();
assert.equal(all.status, 1);
assert.match(all.text, /TEST-001 imports block.*2 open/);
assert.ok(all.text.includes(rule.fix));
assert.equal((await run({ rule: warn.id })).status, 0);
assert.match((await run({ rule: 'unknown' })).errors, /TEST-001.*TEST-002/);
assert.match((await run({ reason: 'why' })).errors, /--accept/);
for (const files of ['src/', 'src/*.ts']) {
  const result = await run({ json: true, files, rule: rule.id });
  assert.equal(result.status, 1);
  assert.deepEqual(JSON.parse(result.text).findings.map((hit) => hit.file), ['src/a.ts']);
}

const tree = path.join(testHome, 'worker');
git('worktree', 'add', '--detach', tree);
fs.mkdirSync(path.join(tree, 'src'));
fs.writeFileSync(path.join(tree, 'src/worker.ts'), code);
const worker = await run({ json: true, rule: rule.id }, undefined, path.join(tree, 'src'));
assert.equal(worker.errors, '');
assert.deepEqual(JSON.parse(worker.text).findings.map((hit) => hit.file), ['src/worker.ts']);

const accept = { accept: true, reason: 'Legacy' };
assert.equal((await run(accept)).status, 1);
assert.equal(fs.existsSync(baseline), false);
assert.equal((await run(accept, 'n')).questions.length, 1);
assert.equal(fs.existsSync(baseline), false);
const pending = runProjectRules(root);
const first = await run({ ...accept, rule: rule.id, files: 'src/' }, 'yes');
assert.equal(first.status, 0);
assert.match(first.questions[0], /Accept 1 finding/);
assert.equal(read().length, 1);
const [entry] = read();
assert.equal(entry.file, 'src/a.ts');
assert.equal(entry.by, 'Owner');
assert.equal(entry.reason, 'Legacy');
assert.ok(Number.isFinite(Date.parse(entry.at)));
assert.throws(() => acceptFindings(root, pending, { at: entry.at }), /baseline changed/);
assert.deepEqual(read(), [entry]);
const accepted = await run({ ...accept, json: true }, 'y');
assert.equal(JSON.parse(accepted.text).findings.length, 3);
assert.match(accepted.errors, /Saved baseline/);
assert.equal(read().length, 4);
assert.match((await run(accept, 'y')).text, /Nothing to accept/);
fs.writeFileSync(file, '');
assert.match((await run()).text, /2 baseline entries no longer match/);
await run({ ...accept, rule: rule.id }, 'y');
assert.equal(read().length, 3);
assert.deepEqual(read().filter((e) => e.file === 'src/a.ts').map((e) => e.rule), [warn.id]);
fs.writeFileSync(baseline, '{');
const invalid = await run();
assert.equal(invalid.status, 1);
assert.match(invalid.errors, /^Cannot read rules-baseline.json[^\n]*$/);
console.log('Check rules passed');
