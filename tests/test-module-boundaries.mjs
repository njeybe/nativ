// Module boundaries: real imports in tracked src files, checked by the general module engine.
// nativ adds two rules the engine does not know: core never imports an optional part, and
// interface-to-interface edges are reported apart. Today's violations sit in a baseline that
// may only shrink. `--write-baseline` rewrites it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { register } from 'tsx/esm/api';

// The engine is read from src, so this runs with plain node and no build.
register();
const { matchesTarget } = await import('../src/modules/state/index.ts');
const { checkModuleMap, moduleOf } = await import('../src/core/rules/module-map.ts');
const { createGraph } = await import('../src/core/rules/import-graph.ts');
const { diskFiles } = await import('../src/core/rules/rule-files.ts');
const { evaluateRules } = await import('../src/core/rules/run-rules.ts');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mapFile = 'docs/architecture/module-map.json';
const factsFile = 'docs/architecture/module-facts.json';
const baselineFile = 'docs/architecture/boundary-baseline.json';

function tracked(spec) {
  const out = execFileSync('git', ['ls-files', '--', spec], { cwd: root, encoding: 'utf8' });
  return out.split('\n').filter(Boolean);
}

const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const map = readJson(mapFile);
const facts = readJson(factsFile);
assert.deepEqual(checkModuleMap(map), [], 'module map follows the general format');

// Groups are interfaces or tools; the map lists them as modules that may import anything.
const kindOf = (name) => (Object.hasOwn(facts.groups, name) ? facts.groups[name].kind : 'module');
const isCore = (name) => facts.modules[name]?.part === 'core';

function isOptional(name, file) {
  if (!isCore(name)) return true;
  return Object.values(facts.modules[name].optionalParts ?? {})
    .some((globs) => globs.some((glob) => matchesTarget(file, glob)));
}

const files = tracked('src').filter((f) => f.endsWith('.ts'));
const fileSet = new Set(files);
assert.ok(files.length > 100, 'tracked src files found');

// The engine's messages, mapped to the strings this baseline has always held.
function violationOf(hit) {
  const deep = /^imports (.+), which is inside /.exec(hit.message);
  if (deep) return `deep: ${hit.file} -> ${deep[1]}`;
  const forbidden = /^module (\S+) may not import module (\S+)$/.exec(hit.message);
  if (forbidden) {
    const target = hit.what.slice(hit.what.indexOf(': ') + 2);
    return `forbidden: ${forbidden[1]} -> ${forbidden[2]} (${hit.file} -> ${target})`;
  }
  return `ownership: ${hit.file}: ${hit.message}`;
}

const rule = {
  id: 'NATIV-MODULES', check: 'modules', mode: 'block', files: ['src/'], except: [],
  reason: 'Modules keep their boundaries.', fix: 'Import through the entry.',
};
const source = diskFiles(root);
const report = evaluateRules([rule], source, { modules: () => map });

const violations = new Set();
const cycles = new Set();
for (const hit of report.open.filter((h) => fileSet.has(h.file))) {
  if (!hit.message.startsWith('modules form a cycle')) {
    violations.add(violationOf(hit));
    continue;
  }
  // Cycles through an interface or tool are not module cycles.
  const names = [...new Set(hit.path)].sort();
  if (names.some((name) => kindOf(name) !== 'module')) continue;
  cycles.add(names.join(' <-> '));
}
for (const cycle of cycles) violations.add(`cycle: ${cycle}`);

const graph = createGraph(source);
const interfaceEdges = new Set();
for (const file of files) {
  const from = moduleOf(map, file);
  for (const ref of graph.refs(file)) {
    if (ref.target.kind !== 'file') continue;
    const target = ref.target.path;
    const to = moduleOf(map, target);
    if (from === null || to === null || from === to) continue;
    if (kindOf(from) === 'interface' && kindOf(to) === 'interface') {
      interfaceEdges.add(`interface: ${from} -> ${to} (${file} -> ${target})`);
    }
    if (kindOf(from) === 'module' && kindOf(to) === 'module' && isCore(from) && isOptional(to, target)) {
      violations.add(`core-to-optional: ${file} -> ${target}`);
    }
  }
}

const current = [...violations, ...interfaceEdges].sort();
console.log(`module cycles: ${cycles.size}`);
console.log(`interface-to-interface edges (reported until milestone 5): ${interfaceEdges.size}`);
for (const edge of [...interfaceEdges].sort()) console.log(`  ${edge}`);

// core-to-optional is never baselined: it fails here and in the baseline file itself.
const isCoreToOptional = (entry) => entry.startsWith('core-to-optional:');
assert.ok(isCoreToOptional('core-to-optional: a.ts -> b.ts'), 'classifier flags a synthetic edge');
assert.ok(!isCoreToOptional('deep: a.ts -> b.ts'), 'classifier ignores other categories');
const coreLeaks = current.filter(isCoreToOptional);
assert.deepEqual(coreLeaks, [], `core imports an optional module:\n${coreLeaks.join('\n')}`);

if (process.argv.includes('--write-baseline')) {
  const body = { about: 'Boundary violations known today. This list may only shrink.', violations: current };
  fs.writeFileSync(path.join(root, baselineFile), `${JSON.stringify(body, null, 2)}\n`);
  console.log(`wrote ${current.length} entries to ${baselineFile}`);
  process.exit(0);
}

assert.deepEqual(tracked(baselineFile), [baselineFile], 'boundary-baseline.json must be git-tracked');
const baselined = readJson(baselineFile).violations;
assert.deepEqual(baselined.filter(isCoreToOptional), [], 'baseline may not hold core-to-optional entries');
const baseline = new Set(baselined);
const added = current.filter((v) => !baseline.has(v));
const fixed = [...baseline].filter((v) => !current.includes(v));
assert.deepEqual(added, [], `new boundary violations:\n${added.join('\n')}`);
assert.deepEqual(fixed, [], `fixed violations still in the baseline, remove them:\n${fixed.join('\n')}`);

console.log(`module boundaries ok (${current.length} baselined)`);
