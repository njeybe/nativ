// Import first: gives this process its own throwaway nativ home, removed when it exits.
import { testHome } from './helpers/test-home.mjs';
// Shipped checks report a stable rule id, mode, reason and fix; all static checks report in one go.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkCodeShape } from '../dist/core/code-shape.js';
import { CircuitBreaker } from '../dist/governor/circuit-breaker.js';
import { saveBaseline } from '../dist/core/rules/rule-baseline.js';
import { runProjectRules } from '../dist/core/rules/run-rules.js';
import { checkRefactor } from '../dist/modules/gate/index.js';
import { contractDriftGate } from '../dist/modules/guards/index.js';
import {
  SHIPPED_RULES, shippedFinding, shippedTag, shippedHelp, formatFinding, formatRuleFindings,
} from '../dist/modules/guards/index.js';
import { verifyBatch } from '../dist/core/verifier.js';

console.log('--- Starting Shipped Rules Tests ---');
const cli = fileURLToPath(new URL('../bin/cli.js', import.meta.url));
const temps = [];

function write(dir, rel, text) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
}

function project(files, { config, contract, ui, targetFiles = Object.keys(files) } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-rules-shipped-'));
  temps.push(dir);
  for (const [rel, text] of Object.entries(files)) write(dir, rel, text);
  if (config) write(dir, '.nativ/config.json', JSON.stringify(config));
  if (contract) write(dir, '.ai/api_contracts.json', JSON.stringify(contract));
  if (ui) write(dir, '.ai/ui_specs.md', ui);
  const task = {
    id: 't1', title: 'T', assignedSubagent: 'backend', dependencies: [], targetFiles,
    status: 'in_progress', verificationCommand: 'node -e "process.exit(0)"', notes: '',
  };
  const plan = {
    projectName: 'rules', overallStatus: 'in_progress', activeMilestoneId: 'm1',
    lastUpdated: new Date().toISOString(),
    milestones: [{ id: 'm1', name: 'M', status: 'in_progress', tasks: [task] }],
  };
  write(dir, '.ai/master_plan.json', JSON.stringify(plan));
  return dir;
}

// ─── The catalog ──────────────────────────────────────────────────────────────
const ids = Object.values(SHIPPED_RULES).map((r) => r.id);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
for (const [kind, rule] of Object.entries(SHIPPED_RULES)) {
  assert.match(rule.id, /^NATIV-[A-Z]+-\d{3}$/, kind);
  assert.ok(rule.reason.trim() && rule.fix.trim(), `${kind} has a reason and a fix`);
  assert.doesNotMatch(rule.fix, /raise|increase|turn .* off|disable/i, `${kind} fix keeps the rule`);
}
console.log('✔ catalog ids, reasons and fixes');

// ─── One passing and one failing fixture per kind, through the real check ─────
function shapeKinds(files, config) {
  const dir = project(files, { config });
  return checkCodeShape(dir, Object.keys(files)).issues.map((i) => i.kind);
}

function driftStyleKinds(file, text) {
  const dir = project({ 'seed.ts': 'const seed = 1;\n' });
  const g = (...a) => spawnSync('git', ['-c', 'core.autocrlf=false', ...a], { cwd: dir });
  g('init', '-q');
  g('config', 'user.email', 't@t.t');
  g('config', 'user.name', 't');
  g('add', '-A');
  g('commit', '-qm', 'init');
  const e = (value) => ({ value, share: 0.9, samples: 10 });
  const js = { indent: e('2'), quotes: e('single'), semicolons: e('always'),
    fileNaming: e('kebab'), moduleSystem: e('esm'), functionNaming: e('mixed') };
  const style = { version: 1, project: { js }, folders: {}, decisions: [], patterns: [] };
  write(dir, '.ai/code_style.json', JSON.stringify(style));
  write(dir, file, text);
  return checkCodeShape(dir, [file]).issues.map((i) => i.kind);
}

const UI = [
  '# UI', '## Component Map',
  '| Region | Component | File path | States | Section |',
  '| :--- | :--- | :--- | :--- | :--- |',
  '| main | <Cart> | src/components/Cart.tsx | | |',
  '| side | <NavMenu> | src/components/Sidebar.tsx | | |',
].join('\n');

function driftKinds({ served, contracted, cart, sidebar }) {
  const routes = served.map((r) => `app.${r.toLowerCase()}('/${r === 'GET' ? 'a' : 'b'}', h);`);
  const files = {
    'src/server.ts': ["import express from 'express';", 'const app = express();', ...routes].join('\n'),
    'src/components/Sidebar.tsx': `export function ${sidebar}() { return null; }\n`,
  };
  if (cart) files['src/components/Cart.tsx'] = 'export function Cart() { return null; }\n';
  const contract = { endpoints: contracted.map((m) => ({ method: m, path: `/${m === 'GET' ? 'a' : 'b'}` })) };
  const dir = project(files, { contract, ui: UI });
  const gate = contractDriftGate(dir, {});
  return [...gate.blocking, ...gate.warnings].map((i) => i.kind);
}

// ─── Refactor checks: a git start commit, the task's start recorded, then the real gate check ───
const REFACTOR_TASK = {
  id: 't1', title: 'Refactor math', status: 'in_progress', claimedAt: '2026-01-01T00:00:00.000Z',
  verificationCommand: 'node check.mjs', targetFiles: ['src/math.mjs'], refactor: { file: 'src/math.mjs' },
};
const PASSING_GATE = { success: true, exitCode: 0, stdout: '', stderr: '', durationMs: 0 };
const BEFORE_REFACTOR = '2025-12-31T00:00:00.000Z';
const ARCH_RULE = {
  id: 'NATIV-ARCH-001', check: 'imports', mode: 'block', files: ['src/'], except: ['src/models/'],
  forbid: ['left-pad'], reason: 'Only the app may import left-pad.', fix: 'Remove the import.',
};
const LEFT_PAD = "import pad from 'left-pad';\n";
const START_MATH = [
  'export function add(a, b) {', '  return a + b;', '}', 'export function sub(a, b) {', '  return a - b;', '}', '',
].join('\n');
const CLEAN_MATH = START_MATH.replace('return a + b;', 'return b + a;');
const WITHOUT_SUB = 'export function add(a, b) {\n  return a + b;\n}\n';
const WITH_MUL = `${START_MATH}export function mul(a, b) {\n  return a * b;\n}\n`;
const TAP_CHECK = [
  "import * as math from './src/math.mjs';",
  'const names = ["add", "sub"];',
  'console.log(`1..${names.length}`);',
  'names.forEach((name, i) => {',
  "  console.log(`${typeof math[name] === 'function' ? 'ok' : 'not ok'} ${i + 1} - ${name}`);",
  '});',
].join('\n');
const REFACTOR_START = { 'check.mjs': TAP_CHECK, 'src/math.mjs': START_MATH };
const REFACTOR_START_WITH_LEFT_PAD = { 'check.mjs': TAP_CHECK, 'src/math.mjs': `${LEFT_PAD}${START_MATH}` };

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function gitProject(files) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-rules-shipped-')));
  temps.push(dir);
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'commit.gpgsign', 'false');
  for (const [rel, text] of Object.entries(files)) write(dir, rel, text);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'start');
  CircuitBreaker.recordBaseline(dir, REFACTOR_TASK.id, git(dir, 'rev-parse', 'HEAD'));
  return dir;
}

/** The baseline entry for the one open hit the rule finds in the file now. */
function baselineEntry(dir) {
  const hit = runProjectRules(dir, { targets: ['src/math.mjs'] }).open[0];
  return { rule: ARCH_RULE.id, file: 'src/math.mjs', what: hit.what, text: hit.text, at: BEFORE_REFACTOR };
}

const kindOfRule = (id) => Object.keys(SHIPPED_RULES).find((kind) => SHIPPED_RULES[kind].id === id);

async function refactorKinds({ start, edit, rules = false, baselined = false }) {
  const dir = gitProject(start);
  if (rules) {
    fs.mkdirSync(path.join(dir, '.ai'), { recursive: true });
    write(dir, '.nativ/config.json', JSON.stringify({ rules: [ARCH_RULE] }));
  }
  if (baselined) saveBaseline(dir, () => [baselineEntry(dir)]);
  for (const [rel, text] of Object.entries(edit)) write(dir, rel, text);
  const outcome = await checkRefactor(dir, dir, REFACTOR_TASK, 60_000, PASSING_GATE);
  return outcome.findings.map((finding) => kindOfRule(finding.rule));
}

const LONG = `const x = "${'a'.repeat(130)}";\n`;
const clean = { served: ['GET'], contracted: ['GET'], cart: true, sidebar: 'NavMenu' };
const fixtures = {
  'long-line': {
    pass: () => shapeKinds({ 'a.ts': 'const x = 1;\n' }),
    fail: () => shapeKinds({ 'a.ts': LONG }),
  },
  'long-comment': {
    pass: () => shapeKinds({ 'a.ts': 'const y = 1;\n// one\nconst z = 2;\n' }),
    fail: () => shapeKinds({ 'a.ts': 'const y = 1;\n// one\n// two\n// three\nconst z = 2;\n' }),
  },
  'config-fallback': {
    pass: () => shapeKinds({ 'a.ts': "const v = Deno.env.get('SVC_A');\n" }),
    fail: () => shapeKinds({ 'a.ts': "const v = Deno.env.get('SVC_A') ?? '';\n" }),
  },
  'style-drift': {
    pass: () => driftStyleKinds('good-name.ts', "const a = '1';\nconst b = '2';\n"),
    fail: () => driftStyleKinds('goodName.ts', 'const a = "1";\nconst b = "2";\nconst c = "3";\n'),
  },
  'undocumented-route': {
    pass: () => driftKinds(clean),
    fail: () => driftKinds({ ...clean, served: ['GET', 'DELETE'] }),
  },
  'missing-route': {
    pass: () => driftKinds(clean),
    fail: () => driftKinds({ ...clean, contracted: ['GET', 'POST'] }),
  },
  'ui-missing-file': {
    pass: () => driftKinds(clean),
    fail: () => driftKinds({ ...clean, cart: false }),
  },
  'ui-missing-component': {
    pass: () => driftKinds(clean),
    fail: () => driftKinds({ ...clean, sidebar: 'Other' }),
  },
  'refactor-behaviour': {
    pass: () => refactorKinds({ start: REFACTOR_START, edit: { 'src/math.mjs': CLEAN_MATH } }),
    fail: () => refactorKinds({ start: REFACTOR_START, edit: { 'src/math.mjs': WITHOUT_SUB } }),
  },
  'refactor-exports': {
    pass: () => refactorKinds({ start: REFACTOR_START, edit: { 'src/math.mjs': CLEAN_MATH } }),
    fail: () => refactorKinds({ start: REFACTOR_START, edit: { 'src/math.mjs': WITH_MUL } }),
  },
  'refactor-baseline': {
    pass: () => refactorKinds({
      start: REFACTOR_START_WITH_LEFT_PAD, edit: { 'src/math.mjs': START_MATH }, rules: true, baselined: true,
    }),
    fail: () => refactorKinds({
      start: REFACTOR_START_WITH_LEFT_PAD, edit: { 'src/math.mjs': `${LEFT_PAD}${CLEAN_MATH}` },
      rules: true, baselined: true,
    }),
  },
};

assert.deepEqual(Object.keys(fixtures).sort(), Object.keys(SHIPPED_RULES).sort(),
  'every shipped kind has a fixture');
for (const [kind, fx] of Object.entries(fixtures)) {
  assert.ok(!(await fx.pass()).includes(kind), `${kind} passes on its passing fixture`);
  assert.ok((await fx.fail()).includes(kind), `${kind} is found on its failing fixture`);
}
console.log('✔ every shipped kind has a passing and a failing fixture');

// ─── Text pieces ──────────────────────────────────────────────────────────────
assert.equal(shippedTag('long-line', 'warn'), '[NATIV-SHAPE-001, warn]');
const help = shippedHelp(['ui-missing-file', 'long-line', 'long-line']);
assert.deepEqual(help, [
  `  NATIV-SHAPE-001: ${SHIPPED_RULES['long-line'].reason} ${SHIPPED_RULES['long-line'].fix}`,
  `  NATIV-UI-001: ${SHIPPED_RULES['ui-missing-file'].reason} ${SHIPPED_RULES['ui-missing-file'].fix}`,
]);
const made = shippedFinding('long-line', 'warn', { file: 'a.ts', line: 2, message: 'too long' });
assert.deepEqual(made, {
  rule: 'NATIV-SHAPE-001', mode: 'warn', file: 'a.ts', line: 2, message: 'too long',
  reason: SHIPPED_RULES['long-line'].reason, fix: SHIPPED_RULES['long-line'].fix,
});
assert.equal(formatFinding(made)[0], 'NATIV-SHAPE-001  a.ts:2  too long  [warn]');
assert.equal(formatFinding({ ...made, line: undefined })[0], 'NATIV-SHAPE-001  a.ts  too long  [warn]');
assert.equal(formatFinding({ ...made, file: undefined, line: undefined })[0],
  'NATIV-SHAPE-001  too long  [warn]');
console.log('✔ tag, help and finding lines');

// ─── formatRuleFindings ───────────────────────────────────────────────────────
const arch = {
  rule: 'NATIV-ARCH-001', mode: 'block', file: 'src/services/user.ts', line: 42, message: 'imports pg',
  reason: 'Only src/models/** may import the database driver.',
  fix: "Use the project's user repository or move the query into the model layer.",
};
assert.equal(formatRuleFindings([]), '');
assert.equal(formatRuleFindings([arch]), [
  'Project rules: 1 finding must be fixed before this task can pass. Fix the code; only the owner changes a rule.',
  '',
  'NATIV-ARCH-001  src/services/user.ts:42  imports pg  [block]',
  'Only src/models/** may import the database driver.',
  "Use the project's user repository or move the query into the model layer.",
].join('\n'));
const cycle = { ...arch, rule: 'NATIV-ARCH-002', line: 3, message: 'closes a cycle',
  path: ['src/a.ts', 'src/b.ts', 'src/a.ts'] };
assert.ok(formatRuleFindings([cycle]).endsWith('\nPath: src/a.ts -> src/b.ts -> src/a.ts'));
const warn = { ...arch, mode: 'warn' };
const mixed = formatRuleFindings([warn, arch, warn]);
assert.ok(mixed.startsWith('Project rules: 1 finding must be fixed'));
assert.match(mixed, /\n\nProject rules: 2 warnings\. Verification is not affected\.\n\n/);
assert.ok(mixed.indexOf('[block]') < mixed.indexOf('[warn]'));
assert.match(formatRuleFindings([warn]), /^Project rules: 1 warning\. Verification is not affected\./);
const thirteen = Array.from({ length: 13 }, (_, i) => ({ ...arch, line: i + 1 }));
const text = formatRuleFindings(thirteen);
assert.match(text, /^Project rules: 13 findings must be fixed/);
assert.equal(text.split('NATIV-ARCH-001  ').length - 1, 10);
assert.ok(text.endsWith('...and 3 more: nativ check rules'));
assert.doesNotMatch(formatRuleFindings(thirteen.map((f) => ({ ...f, mode: 'warn' }))), /must be fixed/);
console.log('✔ formatRuleFindings');

// ─── Both blocking checks report in one run ───────────────────────────────────
function both(config) {
  return project({
    'src/server.ts': `import express from 'express';\nconst app = express();\n${LONG}app.get('/x', h);\n`,
  }, { config, contract: { endpoints: [{ method: 'GET', path: '/y' }] } });
}
const block = { codeStyle: { mode: 'block' }, contractDrift: { mode: 'block', missingRoutes: 'off' } };
const batch = await verifyBatch(both(block), { taskId: 't1' });
assert.equal(batch.failed, 1);
const one = batch.tasks[0].result;
assert.match(one.error, /Code shape check failed: 1 issue\(s\) set to block/);
assert.match(one.error, /Contract drift check failed: 1 issue\(s\) set to block/);
assert.deepEqual(one.ruleFindings.map((f) => f.rule), ['NATIV-SHAPE-001', 'NATIV-API-001']);
assert.ok(one.ruleFindings.every((f) => f.mode === 'block' && f.reason && f.fix));
console.log('✔ code shape and contract drift block in one result');

// ─── nativ task complete prints the finding once, on stderr ───────────────────
function complete(config) {
  const dir = project({ 'a.ts': LONG }, { config });
  const run = spawnSync(process.execPath, [cli, 'task', 'complete', 't1', dir], { encoding: 'utf8' });
  return { run, dir };
}
const count = (text, part) => text.split(part).length - 1;
for (const mode of ['warn', 'block']) {
  const { run } = complete({ codeStyle: { mode } });
  assert.equal(run.status, mode === 'warn' ? 0 : 1, run.stderr);
  const rule = SHIPPED_RULES['long-line'];
  assert.equal(count(run.stderr, `[NATIV-SHAPE-001, ${mode}]`), 1, run.stderr);
  assert.equal(count(run.stderr, 'a.ts:1 line is 143 characters'), 1, run.stderr);
  assert.equal(count(run.stderr, `NATIV-SHAPE-001: ${rule.reason} ${rule.fix}`), 1, run.stderr);
  assert.doesNotMatch(run.stdout, /NATIV-SHAPE/);
}
const quiet = complete({ codeStyle: { mode: 'off' } });
assert.equal(quiet.run.status, 0, quiet.run.stderr);
assert.doesNotMatch(quiet.run.stderr + quiet.run.stdout, /NATIV-/);
console.log('✔ task complete prints rule, mode, place, reason and fix once; off prints nothing');

// ─── nativ verify --json carries ruleFindings ─────────────────────────────────
const jsonDir = project({ 'a.ts': LONG });
const verify = spawnSync(process.execPath, [cli, 'verify', 't1', jsonDir, '--json'], { encoding: 'utf8' });
assert.equal(verify.status, 0, verify.stderr);
const finding = JSON.parse(verify.stdout).tasks[0].result.ruleFindings[0];
assert.deepEqual(Object.keys(finding).sort(),
  ['file', 'fix', 'line', 'message', 'mode', 'reason', 'rule']);
assert.equal(finding.rule, 'NATIV-SHAPE-001');
assert.equal(finding.mode, 'warn');
assert.equal(finding.file, 'a.ts');
assert.equal(finding.line, 1);
assert.doesNotMatch(verify.stderr, /NATIV-/, 'json mode prints nothing extra');
const human = spawnSync(process.execPath, [cli, 'verify', 't1', jsonDir], { encoding: 'utf8' });
assert.equal(count(human.stderr, '[NATIV-SHAPE-001, warn]'), 1, human.stderr);
console.log('✔ verify --json has ruleFindings; human output prints once on stderr');

for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true });
console.log('--- Shipped Rules Tests Passed ---');
