// Pins today's deny list, MCP tool names and palette rows as written-out values.
import { testHome } from './helpers/test-home.mjs';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (rel) => import(pathToFileURL(path.join(root, 'dist', rel)).href);
const { buildDesiredConfig } = await load('core/setup/config-merger.js');
const policy = await load('modules/state/command-policy.js');

const HUMAN_WORDS = [
  'task unlock', 'learn approve', 'learn reject', 'plan approve', 'plan reject',
  'plan agree', 'plan features', 'plan modules', 'style decide', 'digest undo', 'digest seen', 'db sync', 'forget',
  'unsetup', 'delegate grant', 'delegate revoke',
];
const SECRETS = [
  'Read(./.env)', 'Read(./.env.local)', 'Read(./.env.development)', 'Read(./.env.development.local)',
  'Read(./.env.production)', 'Read(./.env.production.local)', 'Read(./**/*.pem)', 'Read(./**/*.key)',
  'Read(./.nativ/*.local.json)',
];
const block = (p) => [
  ...HUMAN_WORDS.map((w) => `Bash(${p} ${w} *)`),
  `Bash(${p} task complete * --no-verify)`,
  `Bash(${p} task complete * --no-verify *)`,
  `Bash(${p} migrate * --remove-old)`,
  `Bash(${p} migrate * --remove-old *)`,
  `Bash(${p} models * --disconnect)`,
  `Bash(${p} models * --disconnect *)`,
];

// The deny list, rule by rule and in order.
const plain = buildDesiredConfig({ command: 'nativ', prefixArgs: [] }).deny;
assert.deepEqual(plain, [...block('nativ'), ...SECRETS], 'deny list for the nativ command');
assert.equal(plain[0], 'Bash(nativ task unlock *)');
assert.equal(plain.length, 31);
const wrapped = buildDesiredConfig({ command: 'node', prefixArgs: ['bin/cli.js'] }).deny;
assert.deepEqual(wrapped, [...block('node bin/cli.js'), ...block('nativ'), ...SECRETS], 'two prefixes');

const TOOLS = [
  'bench', 'check_instructions', 'contract_diff', 'db_diff', 'db_inspect', 'db_status', 'decide', 'digest',
  'doctor', 'evidence', 'finding_add', 'init', 'inbox',
  'learn_propose', 'milestone_archive', 'plan_propose', 'queue_status', 'queue_stop', 'review', 'risk',
  'scorecard', 'status', 'task_add', 'task_block', 'task_complete', 'task_escalate', 'task_list',
  'task_next', 'task_propose_patch', 'task_reclaim', 'task_show', 'task_start', 'test_gen', 'triage',
  'validate', 'verdict', 'verify', 'worktree_create', 'worktree_list', 'worktree_merge', 'worktree_remove',
].sort();
assert.deepEqual(Object.values(policy.MCP_TOOLS).sort(), TOOLS, 'MCP tool names in the policy');
const mcpDir = path.join(root, 'src', 'mcp');
const mcpFiles = fs.readdirSync(mcpDir).filter((n) => n === 'server.ts' || /^tools-.*\.ts$/.test(n));
const serverText = mcpFiles.map((n) => fs.readFileSync(path.join(mcpDir, n), 'utf8')).join('\n');
const registered = [...serverText.matchAll(/registerNativTool\(\s*'(\w+)'/g)].map((m) => m[1]).sort();
assert.deepEqual(registered, TOOLS, 'tools registered in src/mcp');

assert.deepEqual(policy.HUMAN_ONLY_COMMANDS, HUMAN_WORDS);
assert.deepEqual(policy.HUMAN_ONLY_OPTIONS, [
  { command: 'task complete', flag: '--no-verify' },
  { command: 'migrate', flag: '--remove-old' },
  { command: 'models', flag: '--disconnect' },
]);
assert.deepEqual(policy.PALETTE_COMMANDS, [
  ['nativ watch', 'watch live agents activity runs'],
  ['nativ runs list', 'runs list history transcripts'],
  ['nativ scorecard', 'scorecard full team totals first try'],
  ['nativ scorecard --by role', 'scorecard by role team totals'],
  ['nativ bench', 'bench benchmark speed tests'],
]);

// Parse through the real commands; a stub load() captures the options the handler would get.
const { Command } = await import('commander');
const { buildCli } = await load('commands/registry/build-cli.js');
const { ALL_RECORDS, ALL_GROUPS } = await load('commands/registry/index.js');
const reaching = async (name, argv) => {
  let seen;
  const records = ALL_RECORDS.map((r) => (r.cli?.path.join(' ') === name
    ? { ...r, load: async () => (...args) => { seen = args; } }
    : r));
  const program = new Command().exitOverride();
  buildCli(program, records, ALL_GROUPS);
  await program.parseAsync(['node', 'nativ', name, ...argv]);
  assert.ok(seen, `${name} handler was called`);
  return seen[seen.length - 1];
};
const init = await reaching('init', ['--new-id', '--adopt', '--confirm', 'abc', '--legacy-state']);
assert.equal(init.newId, true);
assert.equal(init.adopt, true);
assert.equal(init.confirm, 'abc');
assert.equal(init.legacyState, true);
assert.equal((await reaching('migrate', ['--auto'])).auto, true);

// ---- Everyday commands: grouped help, shortcuts, bare nativ and config ----
const { createProgram, run } = await load('index.js');
const record = (id) => ALL_RECORDS.find((r) => r.id === id);
const temp = () => fs.mkdtempSync(path.join(testHome, 'cli-'));

// Runs one command line in a folder; returns its plain output and exit code.
async function cli(args, cwd = temp()) {
  const real = {
    cwd: process.cwd(), out: process.stdout.write, err: process.stderr.write, exit: process.exit,
  };
  let text = '';
  const capture = (chunk) => { text += chunk; return true; };
  process.chdir(cwd);
  process.stdout.write = capture;
  process.stderr.write = capture;
  process.exit = (status) => { throw Object.assign(new Error('exit'), { exitCode: status }); };
  process.exitCode = 0;
  let code;
  try {
    await run(['node', 'nativ', ...args]);
    code = process.exitCode;
  } catch (err) {
    if (err.exitCode === undefined) throw err;
    code = err.exitCode;
  } finally {
    process.chdir(real.cwd);
    Object.assign(process.stdout, { write: real.out });
    Object.assign(process.stderr, { write: real.err });
    process.exit = real.exit;
    process.exitCode = 0;
  }
  return { text: text.replace(/\x1b\[[0-9;]*m/g, ''), code };
}

const help = (await cli(['--help'])).text;
for (const title of ['Getting started:', 'Development:', 'Management:']) assert.ok(help.includes(title), title);
const primary = [...help.matchAll(/^  ([a-z]+) {2,}/gm)].map((m) => m[1]);
assert.deepEqual(primary, [
  'init', 'doctor', 'plan', 'run', 'status', 'verify', 'review', 'config', 'studio', 'update',
]);
assert.equal((await cli(['help'])).text, help, 'help command shows the same root help');

const all = await cli(['--help-all']);
assert.equal(all.code, 0);
for (const r of ALL_RECORDS.filter((x) => x.cli)) {
  const words = r.cli.path.join(' ');
  assert.ok(new RegExp(`^  ${words}( |$)`, 'm').test(all.text), `--help-all lists ${words}`);
}
assert.ok(all.text.includes('alias: runs replay'), 'aliases are listed');
const advanced = (await cli(['--help-advanced'])).text;
assert.ok(/^  worktree merge /m.test(advanced) && /^  plan approve /m.test(advanced));
assert.ok(!/^  (init|doctor|config) /m.test(advanced), 'primary commands are not repeated');
assert.ok(!(await cli(['init', '--help-all'])).text.includes('Scaffolded'), 'help-all runs no command');

const groupHelp = (name) => {
  let text = '';
  const command = createProgram().commands.find((c) => c.name() === name);
  command.configureOutput({ writeOut: (chunk) => { text += chunk; } }).outputHelp();
  return text;
};
for (const [name, links] of [
  ['plan', 'nativ task, nativ milestone'], ['verify', 'nativ checks'],
  ['review', 'nativ evidence, nativ decide, nativ digest'],
]) assert.ok(groupHelp(name).includes(`Related: ${links}`), `${name} related links`);
assert.ok(groupHelp('plan').includes('approve [options] <id> [targetDir]'), 'group help is kept');

// Unknown commands and options still fail the way they did before the root had an action.
for (const args of [['bogus'], ['bogus', '--json'], ['statsu']]) {
  const out = await cli(args);
  assert.equal(out.code, 1);
  assert.ok(out.text.includes(`unknown command '${args[0]}'`), out.text);
}
assert.ok((await cli(['statsu'])).text.includes('Did you mean status?'));
assert.ok((await cli(['--bogus'])).text.includes("unknown option '--bogus'"));

// Shortcuts share options and handlers with the long paths.
for (const name of ['status', 'pause', 'stop']) {
  const [short, long] = [`run.${name}`, `queue.${name}`];
  assert.equal(record(short).load, record(long).load, `${short} is ${long}`);
  assert.equal(record(short).cli.options, record(long).cli.options);
}
assert.equal(record('run').cli.options, record('queue.start').cli.options);
for (const [short, long] of [['tasks', 'task.list'], ['verify', 'task.verify']]) {
  assert.equal(record(short).cli.description, record(long).cli.description);
  assert.deepEqual(record(short).cli.options, record(long).cli.options);
}
const flags = await reaching('run', ['--concurrency', '3', '--engine', 'cli', '--detach']);
assert.deepEqual(flags, { concurrency: '3', engine: 'cli', detach: true });

const off = temp();
fs.mkdirSync(path.join(off, '.ai'));
fs.mkdirSync(path.join(off, '.nativ'));
fs.writeFileSync(path.join(off, '.nativ', 'config.json'), JSON.stringify({ parts: [] }));
for (const args of [['run'], ['run', 'status'], ['run', 'pause', '--resume'], ['run', 'stop', '--now'], ['stop']]) {
  const out = await cli(args, off);
  assert.equal(out.code, 1, args.join(' '));
  assert.ok(out.text.includes('The queue part is off'), `${args.join(' ')}: ${out.text}`);
}
const typo = await cli(['run', 'stauts'], off);
assert.equal(typo.code, 1);
assert.ok(typo.text.includes("unknown command 'run stauts'") && !typo.text.includes('part is off'));
for (const args of [['status', '--detach'], ['--engine', 'native', 'stop'], ['pause', '--concurrency', '2']]) {
  const invalid = await cli(['run', ...args], off);
  assert.equal(invalid.code, 1);
  assert.match(invalid.text, /for starting a run/);
}
assert.match((await cli(['run', 'help', 'pause'])).text, /--resume/);

// Bare nativ: outside a project, inside one, and with a damaged plan. It writes nothing.
const tree = (dir) => fs.readdirSync(dir, { recursive: true }).sort().join(',');
const outside = temp();
const onboarding = await cli([], outside);
assert.equal(onboarding.code, 0);
assert.ok(onboarding.text.includes('No nativ project') && onboarding.text.includes('nativ init'));
assert.equal(tree(outside), '');

const project = temp();
fs.mkdirSync(path.join(project, '.ai'));
const planFile = path.join(project, '.ai', 'master_plan.json');
const task = (id, status, extra = {}) => ({ id, title: `Title ${id}`, status, dependencies: [], ...extra });
fs.writeFileSync(planFile, JSON.stringify({
  projectName: 'demo', overallStatus: 'in_progress', activeMilestoneId: 'm1',
  milestones: [{
    id: 'm1', name: 'First', status: 'in_progress',
    tasks: [
      task('task-1', 'completed'), task('task-2', 'blocked', { notes: 'no schema' }), task('task-3', 'pending'),
    ],
  }],
}));
fs.writeFileSync(path.join(project, '.ai', 'escalation.json'), JSON.stringify({
  escalations: [{ id: 'esc-1', taskId: 'task-2', status: 'pending_review', summary: 'missing column' }],
}));
const before = tree(project);
const summary = await cli([], project);
assert.equal(summary.code, 0);
for (const expected of [
  'nativ: demo', '1/3 tasks done', 'Milestone m1: First', 'task-2 blocked: no schema',
  'esc-1 waiting on architect', 'nativ task show task-2', 'nativ run ', 'nativ status',
]) assert.ok(summary.text.includes(expected), `${expected}: ${summary.text}`);
assert.equal(tree(project), before, 'the summary is read-only');

const config = await cli(['config'], project);
assert.equal(config.code, 0);
for (const expected of ['Profile: ', 'worker: claude-cli', 'Parts on: ', 'nativ models', 'nativ settings set']) {
  assert.ok(config.text.includes(expected), `${expected}: ${config.text}`);
}
const mutation = await cli(['config', 'set', 'routing.auto', 'true'], project);
assert.equal(mutation.code, 1);
assert.match(mutation.text, /too many arguments/);
assert.equal(tree(project), before, 'config is read-only');

const settingsDir = path.join(project, '.nativ');
fs.mkdirSync(path.join(settingsDir, 'queue.lock'), { recursive: true });
const queued = await cli([], project);
assert.equal(queued.code, 0);
assert.match(queued.text, /nativ run status/);
assert.doesNotMatch(queued.text, /start the queue/);

const completed = temp();
fs.mkdirSync(path.join(completed, '.ai'));
fs.writeFileSync(path.join(completed, '.ai', 'master_plan.json'), JSON.stringify({
  projectName: 'done', activeMilestoneId: 'm2', overallStatus: 'completed',
  milestones: [
    { id: 'm1', name: 'Old', tasks: [], archived: { taskCount: 3, droppedTaskIds: ['task-2'] } },
    { id: 'm2', name: 'Last', tasks: [task('task-4', 'completed'), task('task-5', 'dropped')] },
  ],
}));
const finished = await cli([], completed);
assert.equal(finished.code, 0);
assert.match(finished.text, /completed, 3\/3 tasks done/);
assert.match(finished.text, /nativ verify --milestone m2/);
assert.doesNotMatch(finished.text, /nativ run\b/);

fs.writeFileSync(planFile, '{ damaged');
const damaged = await cli([], project);
assert.equal(damaged.code, 1);
assert.ok(damaged.text.includes('Cannot read the project state'));

// The server throws if the policy and its registrations differ, so it must build with the real list.
const { createMcpServer } = await load('mcp/server.js');
assert.ok(createMcpServer(root), 'server registers every policy tool');
console.log('command registry facts match');
