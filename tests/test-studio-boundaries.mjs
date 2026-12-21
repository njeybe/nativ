// Studio boundaries: Core stays free of React tooling, Studio reaches Core only through the
// contract module, Studio holds no project state, and the contract imports only zod.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONTRACT = 'src/modules/studio-api/index.ts';
const FORBIDDEN_IN_CORE = [
  /^react$/, /^react-dom(\/|$)/, /^vite$/, /^vite-plugin-pwa$/, /^@vitejs\//, /^storybook$/,
  /^@storybook\//, /^lucide-react$/, /^@radix-ui\//, /^web-push$/, /^@playwright\//,
];
const STATE_TERMS = [
  '.ai/', 'master_plan', 'escalation.json', 'statePath', 'resolveState', 'STATE_NAMES',
  '.local/share/nativ', 'core/state',
];
const SOURCE_EXT = /\.(ts|tsx|js|mjs)$/;
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)(['"])([^'"]+)\1/g;

const specsOf = (text) => [...text.matchAll(IMPORT_RE)].map((m) => m[2]);
const isRelative = (spec) => spec.startsWith('./') || spec.startsWith('../');
const resolveSpec = (from, spec) => path.posix.join(path.posix.dirname(from), spec);
const stripExt = (file) => file.replace(/\.(d\.)?(ts|tsx|js|mjs)$/, '');
const isContract = (target) => stripExt(target) === stripExt(CONTRACT)
  || stripExt(target) === stripExt(path.posix.dirname(CONTRACT));
const inStudio = (target) => target === 'studio' || target.startsWith('studio/');

// Rule (a): Core never imports React tooling or reaches into studio/.
export function coreViolations(files) {
  const found = [];
  for (const [file, text] of Object.entries(files)) {
    if (!file.startsWith('src/')) continue;
    for (const spec of specsOf(text)) {
      if (FORBIDDEN_IN_CORE.some((re) => re.test(spec))) found.push(`${file}: imports ${spec}`);
      if (isRelative(spec) && inStudio(resolveSpec(file, spec))) found.push(`${file}: reaches ${spec}`);
    }
  }
  return found;
}

// Rule (b): relative imports in studio/ that leave studio/ must be the contract module.
export function studioImportViolations(files) {
  const found = [];
  for (const [file, text] of Object.entries(files)) {
    if (!file.startsWith('studio/') || !SOURCE_EXT.test(file)) continue;
    for (const spec of specsOf(text)) {
      if (!isRelative(spec)) continue;
      const target = resolveSpec(file, spec);
      if (inStudio(target) || isContract(target)) continue;
      found.push(`${file}: imports ${spec}`);
    }
  }
  return found;
}

// Rule (c): studio/ source names no project state.
export function studioStateViolations(files) {
  const found = [];
  for (const [file, text] of Object.entries(files)) {
    if (!file.startsWith('studio/') || !SOURCE_EXT.test(file)) continue;
    for (const term of STATE_TERMS) {
      if (text.includes(term)) found.push(`${file}: mentions ${term}`);
    }
  }
  return found;
}

// Rule (d): the contract imports only zod.
export function contractViolations(files) {
  const text = files[CONTRACT];
  if (text === undefined) return [`${CONTRACT} is missing`];
  return specsOf(text).filter((spec) => spec !== 'zod').map((spec) => `${CONTRACT}: imports ${spec}`);
}

function trackedFiles() {
  const out = execFileSync('git', ['ls-files', '--', 'src', 'studio'], { cwd: root, encoding: 'utf8' });
  const files = {};
  for (const file of out.split('\n').filter(Boolean)) {
    if (!SOURCE_EXT.test(file)) continue;
    const full = path.join(root, file);
    if (fs.existsSync(full)) files[file] = fs.readFileSync(full, 'utf8');
  }
  return files;
}

let failures = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  ok  ${name}`);
  } catch (err) {
    failures++;
    console.error(`  FAIL ${name}\n    ${err.message}`);
  }
}

const tracked = trackedFiles();
assert.ok(Object.keys(tracked).some((f) => f.startsWith('studio/')), 'tracked studio files found');
assert.ok(Object.keys(tracked).filter((f) => f.startsWith('src/')).length > 100, 'tracked src found');

test('(a) Core imports no React tooling and nothing from studio/', () => {
  assert.deepEqual(coreViolations(tracked), []);
});
test('(b) studio/ leaves studio/ only through the contract module', () => {
  assert.deepEqual(studioImportViolations(tracked), []);
});
test('(c) studio/ source refers to no project state', () => {
  assert.deepEqual(studioStateViolations(tracked), []);
});
test('(d) the contract module imports only zod', () => {
  assert.deepEqual(contractViolations(tracked), []);
});

test('(a) negative: catches React tooling and a studio/ import in src/', () => {
  const bad = {
    'src/a.ts': "import React from 'react';\nimport { x } from '@radix-ui/react-dialog';",
    'src/b.ts': "const v = require('vite');",
    'src/c.ts': "import { y } from '../studio/src/App';",
  };
  assert.equal(coreViolations(bad).length, 4);
  assert.deepEqual(coreViolations({ 'src/ok.ts': "import { z } from 'zod';" }), []);
});
test('(b) negative: catches studio/ imports that leave studio/', () => {
  const bad = {
    'studio/host/x.ts': "import { s } from '../../src/core/state';",
    'studio/src/y.tsx': "const m = await import('../../src/server/studio-server.js');",
  };
  assert.equal(studioImportViolations(bad).length, 2);
  const ok = {
    'studio/host/x.ts': "import { schema } from '../../src/modules/studio-api/index.ts';\nimport z from 'zod';",
    'studio/src/y.tsx': "import { a } from './a';",
  };
  assert.deepEqual(studioImportViolations(ok), []);
});
test('(c) negative: catches project state in studio/ source', () => {
  const bad = { 'studio/host/x.ts': "const p = '.ai/master_plan.json'; statePath();" };
  assert.equal(studioStateViolations(bad).length, 3);
  assert.deepEqual(studioStateViolations({ 'studio/src/a.ts': 'export const a = 1;' }), []);
});
test('(d) negative: catches a non-zod import in the contract', () => {
  const bad = { [CONTRACT]: "import { z } from 'zod';\nimport fs from 'node:fs';" };
  assert.deepEqual(contractViolations(bad), [`${CONTRACT}: imports node:fs`]);
});

if (failures > 0) {
  console.error(`${failures} test(s) failed`);
  process.exit(1);
}
console.log('studio boundaries ok');
