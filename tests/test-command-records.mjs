import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Golden CLI help: built in-process, fixed width, no colours.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const snapshotPath = path.join(repoRoot, 'tests', 'fixtures', 'cli-help', 'snapshot.json');
const { createProgram } = await import(pathToFileURL(path.join(repoRoot, 'dist', 'index.js')).href);

function describeOption(o) {
  return {
    flags: o.flags, description: o.description, required: o.required, optional: o.optional,
    mandatory: o.mandatory, negate: o.negate, variadic: o.variadic, hidden: o.hidden,
    defaultValue: o.defaultValue ?? null, defaultValueDescription: o.defaultValueDescription ?? null,
    choices: o.argChoices ?? null,
  };
}

function describeCommand(cmd, trail) {
  cmd.configureHelp({ helpWidth: 80 });
  const entry = {
    name: trail.join(' '),
    aliases: cmd.aliases(),
    description: cmd.description(),
    arguments: cmd.registeredArguments.map((a) => ({
      name: a.name(), required: a.required, variadic: a.variadic,
      description: a.description, defaultValue: a.defaultValue ?? null, choices: a.argChoices ?? null,
    })),
    options: cmd.options.map(describeOption),
    help: cmd.helpInformation(),
  };
  const subs = cmd.commands.flatMap((c) => describeCommand(c, [...trail, c.name()]));
  return [entry, ...subs];
}

const program = createProgram();
const current = describeCommand(program, [program.name()]);
const text = JSON.stringify(current, null, 2) + '\n';

if (process.argv.includes('--write-snapshot')) {
  fs.writeFileSync(snapshotPath, text);
  console.log(`snapshot written: ${current.length} commands`);
  process.exit(0);
}

const expected = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
assert.equal(current.length, expected.length, 'command count changed');
current.forEach((c, i) => assert.deepStrictEqual(c, expected[i], `help drifted for "${c.name}"`));
console.log(`CLI help snapshot matches (${current.length} commands)`);

// ---- Command records (db, queue, runs, mcp) ----
const { RUN_RECORDS } = await import(pathToFileURL(path.join(repoRoot, 'dist', 'commands', 'registry', 'run.js')).href);
const { buildDesiredConfig } = await import(pathToFileURL(path.join(repoRoot, 'dist', 'core', 'setup', 'config-merger.js')).href);
const { ROLE_TABLE } = await import(pathToFileURL(path.join(repoRoot, 'dist', 'core', 'roles.js')).href);

const registry = await import(pathToFileURL(path.join(repoRoot, 'dist', 'commands', 'registry', 'index.js')).href);
const EVERY_RECORD = registry.ALL_RECORDS;
// Records with a CLI command; the rest are MCP-only.
const ALL_RECORDS = EVERY_RECORD.filter((r) => r.cli);

const ids = ALL_RECORDS.map((r) => r.id);
assert.equal(new Set(ids).size, ids.length, 'record ids must be unique');

// Each record maps to exactly one command in the built program.
const names = current.map((c) => c.name);
for (const r of ALL_RECORDS) {
  const full = ['nativ', ...r.cli.path].join(' ');
  assert.equal(names.filter((n) => n === full).length, 1, `record ${r.id} must map to one command`);
}

// Each MCP name is a tool registered under src/mcp, claimed once.
const mcpDir = path.join(repoRoot, 'src', 'mcp');
const mcpFiles = fs.readdirSync(mcpDir).filter((n) => n === 'server.ts' || /^tools-.*\.ts$/.test(n));
const serverText = mcpFiles.map((n) => fs.readFileSync(path.join(mcpDir, n), 'utf8')).join('\n');
const registered = new Set([...serverText.matchAll(/registerNativTool\(\s*'(\w+)'/g)].map((m) => m[1]));
const claimed = ALL_RECORDS.map((r) => r.mcpTool).filter((t) => t !== null);
assert.equal(new Set(claimed).size, claimed.length, 'an MCP tool is claimed twice');
for (const tool of claimed) assert.ok(registered.has(tool), `MCP tool ${tool} is not registered in src/mcp`);

// Human-only flags match the deny rules in buildDesiredConfig.
const deny = buildDesiredConfig({ command: 'nativ', prefixArgs: [] }).deny;
// Option-only rules (task complete --no-verify, migrate --remove-old) guard one flag, not the command.
const { HUMAN_ONLY_OPTIONS } = await import(
  pathToFileURL(path.join(repoRoot, 'dist', 'modules', 'state', 'index.js')).href
);
const OPTION_RULES = new Set(HUMAN_ONLY_OPTIONS.map((o) => o.command));
const deniedPaths = new Set(
  deny.map((d) => /^Bash\(nativ ([a-z ]+?) \*/.exec(d)?.[1]).filter((p) => p && !OPTION_RULES.has(p)),
);
const groups = new Set(ALL_RECORDS.map((r) => r.cli.path[0]));
for (const r of ALL_RECORDS) {
  const denied = deniedPaths.has(r.cli.path.join(' '));
  assert.equal(r.humanOnly, denied, `human-only flag of ${r.id} must match the deny rules`);
}
for (const p of deniedPaths) {
  if (!groups.has(p.split(' ')[0])) continue;
  assert.ok(ALL_RECORDS.some((r) => r.cli.path.join(' ') === p), `denied command "${p}" has no record`);
}

// Roles come from the role table: empty for human-only, non-empty otherwise.
const roleIds = new Set(ROLE_TABLE.map((r) => r.id));
for (const r of ALL_RECORDS) {
  if (r.humanOnly) assert.deepEqual(r.roles, [], `${r.id} is human-only, so it allows no role`);
  else assert.ok(r.roles.length > 0, `${r.id} needs roles`);
  for (const role of r.roles) assert.ok(roleIds.has(role), `${r.id}: ${role} is not in ROLE_TABLE`);
}

// Option-level human-only: --no-verify on task complete matches its deny rule.
const complete = ALL_RECORDS.find((r) => r.id === 'task.complete');
assert.ok(deny.some((d) => /^Bash\(nativ task complete \* --no-verify\)/.test(d)), 'deny rule missing');
const humanOpts = ALL_RECORDS.flatMap((r) => r.cli.options.filter((o) => o.humanOnly).map((o) => `${r.id} ${o.flags}`));
assert.deepEqual(
  humanOpts.sort(),
  ['migrate --remove-old', 'models --disconnect <provider>', 'task.complete --no-verify'],
  'only the HUMAN_ONLY_OPTIONS flags are human-only by option',
);
assert.ok(complete.cli.options.find((o) => o.flags === '--no-verify').humanOnly);
// Every option the policy lists is marked on its command record.
for (const { command, flag } of HUMAN_ONLY_OPTIONS) {
  const record = ALL_RECORDS.find((r) => r.cli.path.join(' ') === command);
  assert.ok(record, `${command} has no record`);
  const option = record.cli.options.find((o) => o.flags.split(/[ ,]+/).includes(flag));
  assert.ok(option?.humanOnly, `${command} ${flag} must be marked humanOnly`);
}

// Each option's required flag matches the snapshot's mandatory flag.
for (const r of ALL_RECORDS) {
  const entry = expected.find((e) => e.name === ['nativ', ...r.cli.path].join(' '));
  for (const o of r.cli.options) {
    const snap = entry.options.find((x) => x.flags === o.flags);
    assert.ok(snap, `${r.id}: option ${o.flags} missing from snapshot`);
    assert.equal(Boolean(o.required), snap.mandatory, `${r.id}: required of ${o.flags} must match mandatory`);
  }
}

// Escalation resolve is limited to the roles that hold its verb.
const verbRoles = ROLE_TABLE.filter((x) => x.verbs.includes('escalation resolve')).map((x) => x.id);
assert.deepEqual(ALL_RECORDS.find((r) => r.id === 'escalation.resolve').roles, verbRoles);

// Plan edit is an architect verb; the rest of the plan verbs stay open to task roles.
const planEditRoles = ROLE_TABLE.filter((x) => x.verbs.includes('plan edit')).map((x) => x.id);
assert.deepEqual(ALL_RECORDS.find((r) => r.id === 'plan.edit').roles, planEditRoles);

// Bare "digest" still resolves to its list subcommand.
const digestCmd = program.commands.find((c) => c.name() === 'digest');
const defaults = ALL_RECORDS.filter((r) => r.cli.isDefault).map((r) => r.id);
assert.deepEqual(defaults, ['digest.list'], 'only digest list is a default subcommand');
assert.equal(digestCmd._defaultCommandName, 'list', 'bare digest must run list');

// Coverage both ways: every command has a record, every record a command or an MCP tool.
const withCommand = new Set(ALL_RECORDS.map((r) => ['nativ', ...r.cli.path].join(' ')));
const groupNames = new Set(ALL_RECORDS.filter((r) => r.cli.path.length > 1).map((r) => `nativ ${r.cli.path[0]}`));
for (const c of current) {
  if (c.name === 'nativ' || groupNames.has(c.name)) continue;
  assert.ok(withCommand.has(c.name), `command "${c.name}" has no record`);
}
for (const r of EVERY_RECORD) assert.ok(r.cli || r.mcpTool, `${r.id} has neither a command nor an MCP tool`);
const allClaimed = new Set(EVERY_RECORD.map((r) => r.mcpTool).filter(Boolean));
for (const tool of registered) assert.ok(allClaimed.has(tool), `MCP tool ${tool} has no record`);
assert.equal(new Set(EVERY_RECORD.map((r) => r.id)).size, EVERY_RECORD.length, 'record ids must be unique');
const claimedAll = EVERY_RECORD.map((r) => r.mcpTool).filter(Boolean);
assert.equal(new Set(claimedAll).size, claimedAll.length, 'an MCP tool is claimed twice');

console.log(`command records match (${ALL_RECORDS.length} records)`);
