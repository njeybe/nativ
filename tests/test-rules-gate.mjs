import { testHome } from './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMcpServer } from '../dist/mcp/server.js';

const cli = fileURLToPath(new URL('../bin/cli.js', import.meta.url));
const file = 'src/services/user.ts';
const rule = {
  id: 'NATIV-ARCH-001', check: 'imports', mode: 'block', files: ['src/'], except: ['src/models/'],
  forbid: ['pg'], reason: 'Only models may import pg.', fix: 'Use the user model.',
};
const config = '.nativ/config.json';
const plan = '.ai/master_plan.json';
const write = (root, name, value) => fs.writeFileSync(path.join(root, name), JSON.stringify(value));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });

function fixture(settings = {}, verificationCommand = 'node -e "process.exit(0)"', targetFiles = [file]) {
  const root = fs.mkdtempSync(path.join(testHome, 'project-'));
  fs.cpSync(new URL('./fixtures/rules-project/', import.meta.url), root, { recursive: true });
  fs.mkdirSync(path.join(root, '.ai'));
  fs.mkdirSync(path.join(root, '.nativ'));
  write(root, config, { profile: 'solo', rules: [rule], ...settings });
  const task = {
    id: 't1', title: 'User service', status: 'in_progress', assignedSubagent: 'backend',
    verificationCommand, dependencies: [], targetFiles, notes: '',
  };
  write(root, plan, {
    projectName: 'rules', activeMilestoneId: 'm1', overallStatus: 'in_progress', lastUpdated: new Date().toISOString(),
    milestones: [{ id: 'm1', name: 'First', status: 'in_progress', tasks: [task] }],
  });
  git(root, 'init', '-q');
  git(root, 'add', 'src', 'package.json', 'tsconfig.json', plan);
  git(root, '-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'fixture');
  fs.appendFileSync(path.join(root, file), '\n');
  return root;
}

function run(cwd, status, ...args) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });
  assert.equal(result.status, status, result.stdout + result.stderr);
  return result;
}

function verify(cwd, code = 1) {
  return JSON.parse(run(cwd, code, 'verify', 't1', '--json').stdout).tasks[0].result;
}

function once(text, mode = 'block') {
  for (const part of [rule.id, '[' + mode + ']', file + ':1', rule.reason, rule.fix]) {
    assert.equal(text.split(part).length, 2, part + ' in ' + text);
  }
}

const complete = (root, code) => run(root, code, 'task', 'complete', 't1').stderr;
const status = (root) => JSON.parse(fs.readFileSync(path.join(root, plan))).milestones[0].tasks[0].status;
function fix(root) {
  fs.copyFileSync(path.join(root, 'src/services/user.fixed.txt'), path.join(root, file));
}

const root = fixture();
const result = verify(root);
assert.equal(result.error, 'Project rules failed: 1 finding set to block (NATIV-ARCH-001)');
const expected = {
  rule: rule.id, mode: 'block', file, line: 1, reason: rule.reason, fix: rule.fix, message: 'imports pg',
};
assert.deepEqual(result.ruleFindings, [expected]);
once(run(root, 1, 'verify', 't1').stderr);
once(complete(root, 1));
assert.equal(status(root), 'in_progress');
fix(root);
assert.equal(verify(root, 0).success, true);
complete(root, 0);
assert.equal(status(root), 'completed');

const warn = { rules: [{ ...rule, mode: 'warn' }] };
once(complete(fixture(warn), 0), 'warn');
const skipped = fixture(warn, 'none');
once(run(skipped, 0, 'verify', 't1').stderr, 'warn');
once(complete(skipped, 0), 'warn');
const blocked = fixture({}, 'none');
once(complete(blocked, 1));
assert.equal(status(blocked), 'in_progress');
const off = fixture({ rules: [{ ...rule, mode: 'off' }] });
assert.doesNotMatch(complete(off, 0), /Project rules|NATIV-ARCH/);
const absent = fixture({ rules: undefined }, 'none');
const before = run(absent, 0, 'verify', 't1');
assert.ok(!('ruleFindings' in verify(absent, 0)));
write(absent, config, { profile: 'solo', rules: [] });
const after = run(absent, 0, 'verify', 't1');
assert.equal(before.stdout, after.stdout);
assert.equal(before.stderr, after.stderr);

const both = fixture({ codeStyle: { mode: 'block' } });
fs.appendFileSync(path.join(both, file), '// ' + 'x'.repeat(140));
const combined = complete(both, 1);
assert.match(combined, /NATIV-ARCH-001/);
assert.match(combined, /NATIV-SHAPE-001/);
const untracked = fixture({}, undefined, ['src/']);
fix(untracked);
fs.writeFileSync(path.join(untracked, 'src/services/new.ts'), "import 'pg';");
assert.equal(verify(untracked).ruleFindings[0].file, 'src/services/new.ts');
assert.match(verify(fixture({ rules: [{ ...rule, mode: 'wrong' }] })).error, /rules\[0\].mode/);

const main = fixture();
const tree = path.join(main, '.worktrees', 'task-t1');
git(main, 'worktree', 'add', '--detach', tree);
fs.mkdirSync(path.join(tree, '.nativ'), { recursive: true });
write(tree, config, { rules: [] });
assert.deepEqual(verify(tree).ruleFindings, [expected]);

const server = createMcpServer(fixture());
const call = async (tool) => (await server._registeredTools[tool].handler({ taskId: 't1' }, {})).content[0].text;
assert.deepEqual(JSON.parse(await call('nativ_verify')).tasks[0].result.ruleFindings, [expected]);
once(await call('nativ_task_complete'));
console.log('Project rules gate passed');
