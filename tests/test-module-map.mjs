// Module map: every tracked src file has one owner, and the allowed edges form a downward DAG.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mapFile = 'docs/architecture/module-map.json';
const factsFile = 'docs/architecture/module-facts.json';

function tracked(spec) {
  const out = execFileSync('git', ['ls-files', '--', spec], { cwd: root, encoding: 'utf8' });
  return out.split('\n').filter(Boolean);
}

assert.deepEqual(tracked(mapFile), [mapFile], 'module-map.json must be git-tracked');
const map = JSON.parse(fs.readFileSync(path.join(root, mapFile), 'utf8'));
const facts = JSON.parse(fs.readFileSync(path.join(root, factsFile), 'utf8'));

const NAMES = [
  'state', 'settings', 'plan', 'gate', 'guards', 'governance', 'contracts',
  'execution', 'insights', 'learning', 'setup', 'release', 'db', 'studio', 'studio-api', 'app',
];
const LAYERS = Object.keys(facts.layers);
const modules = map.modules;
const groups = facts.groups;
const isGroup = (name) => Object.hasOwn(groups, name);
const rank = (name) => LAYERS.indexOf(facts.modules[name].layer);
const isCore = (name) => facts.modules[name].part === 'core';

function toRegex(glob) {
  const body = glob.split('**').map((s) => s.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*'));
  return new RegExp(`^${body.join('.*')}$`);
}

const matches = (globs, file) => (globs ?? []).some((g) => toRegex(g).test(file));

// Modules: names, layers and parts. Groups are listed in the map too, with no layer.
const moduleNames = Object.keys(modules).filter((name) => !isGroup(name));
assert.deepEqual(moduleNames.sort(), [...NAMES].sort(), 'module names');
assert.deepEqual(Object.keys(facts.modules).sort(), [...NAMES].sort(), 'facts know every module');
for (const name of NAMES) {
  const fact = facts.modules[name];
  assert.ok(LAYERS.includes(fact.layer), `${name}: layer ${fact.layer}`);
  assert.equal(typeof fact.part, 'string', `${name}: part`);
  assert.ok(Array.isArray(modules[name].owns) && modules[name].owns.length > 0, `${name}: owns`);
  for (const globs of Object.values(fact.optionalParts ?? {})) {
    for (const g of globs) assert.ok(modules[name].owns.includes(g), `${name}: optional glob ${g} not owned`);
  }
}

// Groups: interfaces and tools, never modules.
for (const [name, group] of Object.entries(groups)) {
  assert.ok(!NAMES.includes(name), `group ${name} shadows a module`);
  assert.ok(['interface', 'tool'].includes(group.kind), `group ${name}: kind`);
  assert.equal(modules[name].mayImport, '*', `group ${name} may import any module`);
}
const tools = Object.keys(groups).filter((g) => groups[g].kind === 'tool');
assert.ok(tools.some((g) => modules[g].owns.includes('src/core/benchmark.ts')), 'benchmark is a tool');

// Every tracked src/**/*.ts file maps to exactly one owner.
const owners = Object.entries(modules).map(([name, m]) => ({ name, owns: m.owns, except: m.except }));
const files = tracked('src').filter((f) => f.endsWith('.ts'));
assert.ok(files.length > 100, 'tracked src files found');
const unmapped = [];
const doubled = [];
for (const file of files) {
  const hits = owners.filter((o) => matches(o.owns, file) && !matches(o.except, file));
  if (hits.length === 0) unmapped.push(file);
  if (hits.length > 1) doubled.push(`${file} (${hits.map((h) => h.name).join(', ')})`);
}
assert.deepEqual(unmapped, [], `unmapped files:\n${unmapped.join('\n')}`);
assert.deepEqual(doubled, [], `double-mapped files:\n${doubled.join('\n')}`);

// Allowed edges: known names, downward only, core never imports optional.
const edges = Object.fromEntries(NAMES.map((name) => [name, modules[name].mayImport]));
for (const [from, list] of Object.entries(edges)) {
  assert.ok(Array.isArray(list), `${from} lists the modules it may import`);
  for (const to of list) {
    assert.ok(NAMES.includes(to), `${from} -> unknown ${to}`);
    assert.notEqual(from, to, `${from} lists itself`);
    assert.ok(rank(to) <= rank(from), `${from} (${facts.modules[from].layer}) -> ${to} points up`);
    if (isCore(from)) assert.ok(isCore(to), `core ${from} -> optional ${to}`);
  }
}

// Acyclic: depth-first search over the edge table.
const seen = new Map();
function visit(name, trail) {
  if (seen.get(name) === 'done') return;
  assert.notEqual(seen.get(name), 'open', `cycle: ${[...trail, name].join(' -> ')}`);
  seen.set(name, 'open');
  for (const to of edges[name]) visit(to, [...trail, name]);
  seen.set(name, 'done');
}
for (const name of NAMES) visit(name, []);

// Single writers and undo owners.
const STATE_FILES = [
  '.ai/master_plan.json', '.ai/escalation.json', '.ai/db_schema.json', '.ai/api_contracts.json',
  '.ai/plan_changes.json', '.ai/owner_shadow.jsonl', '.ai/learnings.json', '.ai/code_style.json',
  '.ai/review_digest.json',
  '.nativ/config.json', '.nativ/telemetry.json', '.claude/settings.json',
];
assert.deepEqual(Object.keys(facts.stateOwners).sort(), [...STATE_FILES].sort(), 'state owner files');
for (const [file, owner] of Object.entries(facts.stateOwners)) {
  assert.ok(NAMES.includes(owner), `${file}: owner ${owner} is not a module`);
}
const KINDS = ['lesson', 'plan_change', 'style', 'escalation', 'task_add'];
assert.deepEqual(Object.keys(facts.undoOwners).sort(), [...KINDS].sort(), 'undo owner kinds');
for (const [kind, owner] of Object.entries(facts.undoOwners)) {
  assert.ok(NAMES.includes(owner), `${kind}: undo owner ${owner} is not a module`);
}

console.log('module map ok');
