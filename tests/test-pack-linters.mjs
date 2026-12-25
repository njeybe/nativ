import { testHome } from './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadShippedPacks } from '../dist/core/packs/pack-loader.js';
import { suggestChecks } from '../dist/core/packs/pack-detect.js';

const packs = loadShippedPacks();
function suggested(files, command, expected) {
  const dir = fs.mkdtempSync(path.join(testHome, 'pack-'));
  for (const [file, contents] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), contents);
  const checks = suggestChecks(dir, packs);
  assert.equal(checks.some((s) => s.command === command), expected, command + ' in ' + JSON.stringify(files));
}

const node = (deps = {}, scripts = {}) => ({
  'package.json': JSON.stringify({ devDependencies: { typescript: '5', ...deps }, scripts }),
  'tsconfig.json': '{}',
});
suggested(node(), 'npm run lint', false);
suggested(node({}, { lint: 'eslint .' }), 'npm run lint', true);

const cruise = node({ 'dependency-cruiser': '1' });
const command = 'npx depcruise src';
suggested(cruise, command, false);
for (const ext of ['js', 'cjs', 'mjs', 'json']) {
  const file = '.dependency-cruiser.' + ext;
  suggested({ ...node(), [file]: '{}' }, command, false);
  suggested({ ...cruise, [file]: '{}' }, command, true);
}

for (const [tool, lint] of [['ruff', 'python -m ruff check .'], ['import-linter', 'lint-imports']]) {
  suggested({ 'pyproject.toml': '[project]\ndependencies = []' }, lint, false);
  suggested({ 'pyproject.toml': `[project]\ndependencies = ["${tool}"]` }, lint, true);
}

const go = { 'go.mod': 'module demo' };
suggested(go, 'golangci-lint run', false);
for (const ext of ['yml', 'yaml', 'toml', 'json']) {
  suggested({ ...go, ['.golangci.' + ext]: '' }, 'golangci-lint run', true);
}
console.log('test-pack-linters: ok');
