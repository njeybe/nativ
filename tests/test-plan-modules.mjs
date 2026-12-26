// Module map: the owner-only writer, the first-map suggestion, loosening diffs and the worker guard.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeTmpRoot } from './helpers/tmp-root.mjs';
import { makeExternalProject } from './helpers/external-project.mjs';
import { diffModuleMaps, runPlanModules, suggestModuleMap } from '../dist/commands/plan-modules.js';
import { checkModuleMap } from '../dist/core/rules/module-map.js';
import { checkWrite, evaluateHookPayload, stateShellWriteReason } from '../dist/core/enforcement.js';
import { staticGuard } from '../dist/core/hooks/static-guard.js';
import { HUMAN_ONLY_COMMANDS, resolveState, statePath } from '../dist/modules/state/index.js';

console.log('--- Starting Plan Modules Tests ---');

function write(root, rel, text) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
}

// Loosening: each kind of loosened entry is named.
const before = {
  version: 1,
  layout: 'modular-monolith',
  modules: {
    auth: { owns: ['src/auth/**'], mayImport: ['orders'], entry: ['src/auth/index.ts'] },
    orders: { owns: ['src/orders/**'], mayImport: [] },
    tools: { owns: ['src/tools/**'], mayImport: ['orders'] },
  },
  packages: { pack: ['auth'] },
};
const after = {
  version: 1,
  layout: 'modular-monolith',
  modules: {
    auth: {
      owns: ['src/auth/**'], mayImport: ['orders', 'billing'],
      entry: ['src/auth/index.ts', 'src/auth/x.ts'], exports: ['login'],
    },
    billing: { owns: ['src/billing/**'], mayImport: [] },
    tools: { owns: ['src/tools/**'], mayImport: '*' },
  },
};
const diff = diffModuleMaps(before, after);
assert.deepEqual(diff.added, ['billing']);
assert.deepEqual(diff.removed, ['orders']);
assert.deepEqual(diff.changed, ['auth', 'tools']);
for (const line of [
  'module orders removed',
  'package pack removed',
  'auth may now import billing',
  'auth has a new entry src/auth/x.ts',
  'auth exports login',
  'tools may now import any module',
]) {
  assert.ok(diff.loosened.includes(line), `loosening named: ${line}`);
}
const narrowAuth = { auth: { owns: ['src/auth/login/**'], mayImport: [] } };
const narrower = diffModuleMaps(before, { ...after, modules: narrowAuth });
assert.ok(narrower.loosened.includes('auth no longer owns src/auth/**'), 'files moved out of owns are named');
assert.deepEqual(diffModuleMaps(null, after).loosened, [], 'a first map loosens nothing');

// Validation names each problem.
const bad = checkModuleMap({
  version: 2,
  layout: 'flat',
  modules: { 'a b': { owns: [], mayImport: ['ghost'] } },
});
const paths = bad.map((p) => p.path);
assert.ok(paths.includes('moduleMap.version'), 'version named');
assert.ok(paths.includes('moduleMap.layout'), 'layout named');
assert.ok(paths.includes('moduleMap.modules.a b'), 'module name named');
assert.ok(paths.includes('moduleMap.modules.a b.owns'), 'empty owns named');
assert.ok(paths.includes('moduleMap.modules.a b.mayImport[0]'), 'unknown mayImport named');

// Suggestion for a monolith: folders under src, entry index, imports found today.
const mono = makeTmpRoot('plan-modules-mono-');
write(mono, 'src/auth/index.ts', "import { order } from '../orders/index.js';\nexport const login = 1;\n");
write(mono, 'src/orders/index.ts', 'export const order = 1;\n');
write(mono, 'src/orders/list.ts', "import { login } from '../auth/index.js';\nexport const list = login;\n");
const monoMap = suggestModuleMap(mono);
assert.equal(monoMap.layout, 'modular-monolith');
assert.deepEqual(monoMap.modules.auth, {
  owns: ['src/auth/**'], mayImport: ['orders'], entry: ['src/auth/index.ts'],
});
assert.deepEqual(monoMap.modules.orders, {
  owns: ['src/orders/**'], mayImport: ['auth'], entry: ['src/orders/index.ts'],
});
assert.deepEqual(checkModuleMap(monoMap), [], 'the suggestion is itself valid');

// Suggestion for a monorepo: one module per workspace package, deps on other workspaces.
const repo = makeTmpRoot('plan-modules-repo-');
write(repo, 'package.json', JSON.stringify({ name: 'root', workspaces: ['packages/*'] }));
write(repo, 'packages/core/package.json', JSON.stringify({ name: '@acme/core', main: './src/index.ts' }));
write(repo, 'packages/core/src/index.ts', 'export const core = 1;\n');
write(repo, 'packages/web/package.json', JSON.stringify({
  name: '@acme/web', main: 'dist/index.js', dependencies: { '@acme/core': '1.0.0' },
}));
write(repo, 'packages/web/src/index.ts', 'export const web = 1;\n');
const repoMap = suggestModuleMap(repo);
assert.equal(repoMap.layout, 'monorepo');
assert.deepEqual(repoMap.modules['acme-core'], {
  owns: ['packages/core/**'], mayImport: [], entry: ['packages/core/src/index.ts'],
});
assert.deepEqual(repoMap.modules['acme-web'], { owns: ['packages/web/**'], mayImport: ['acme-core'] });
assert.deepEqual(checkModuleMap(repoMap), []);

// The owner-only writer refuses an agent: no terminal, nothing written.
if (!process.stdin.isTTY) {
  const dir = makeTmpRoot('plan-modules-headless-');
  const file = path.join(dir, 'map.json');
  fs.writeFileSync(file, JSON.stringify(monoMap), 'utf8');
  const errors = [];
  const logError = console.error;
  console.error = (...a) => errors.push(a.join(' '));
  try {
    await runPlanModules(file, mono, { yes: true });
  } finally {
    console.error = logError;
  }
  assert.equal(process.exitCode, 1, 'refused without a terminal');
  process.exitCode = 0;
  assert.ok(errors.join('\n').includes('nativ plan modules'), 'names the refused command');
  assert.equal(fs.existsSync(statePath(resolveState(mono), 'moduleMap')), false, 'nothing written');
}

// A worker cannot write the module map, by a tool call or by a shell command.
const project = makeExternalProject();
process.env.NATIV_HOME = project.home;
delete process.env.NATIV_ROLE;
const mapFile = statePath(resolveState(project.repo), 'moduleMap');
const verdict = checkWrite({ filePath: mapFile, toolName: 'Write', cwd: project.repo, role: 'worker', mode: 'block' });
assert.equal(verdict.decision, 'deny', 'worker write to the module map is refused');
const hook = evaluateHookPayload(
  { tool_name: 'Write', tool_input: { file_path: mapFile }, cwd: project.repo },
  { mode: 'block', role: 'worker' },
);
assert.equal(hook.output.hookSpecificOutput.permissionDecision, 'deny', 'hook answers deny');
const fwd = mapFile.replace(/\\/g, '/');
assert.ok(stateShellWriteReason(`echo {} > "${fwd}"`, project.repo), 'shell redirect into the map is refused');

// The verb is human-only; the suggestion verb stays open to agents.
assert.ok(HUMAN_ONLY_COMMANDS.includes('plan modules'), 'plan modules is human-only');
assert.ok(!HUMAN_ONLY_COMMANDS.includes('plan suggest-modules'), 'plan suggest-modules is open');
const denied = staticGuard({ tool_name: 'Bash', tool_input: { command: 'nativ plan modules map.json' } });
assert.equal(denied?.kind, 'deny', 'the static guard denies plan modules for agents');
const allowed = staticGuard({ tool_name: 'Bash', tool_input: { command: 'nativ plan suggest-modules' } });
assert.notEqual(allowed?.kind, 'deny', 'the static guard allows plan suggest-modules');

project.cleanup();
console.log('--- Plan Modules Tests passed ---');
