import { testHome } from './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { baselinePath, loadBaseline, saveBaseline } from '../dist/core/rules/rule-baseline.js';
import { readBaselineHistory } from '../dist/core/rules/baseline-history.js';
import { shrinkBaseline } from '../dist/core/rules/engine.js';
import { runProjectRules } from '../dist/core/rules/run-rules.js';
import { resolveState, statePath } from '../dist/modules/state/index.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = fs.mkdtempSync(path.join(testHome, 'shrink-'));
const file = 'src/services/user.ts';
const other = 'src/services/other.ts';
const rule = {
  id: 'NATIV-ARCH-001', check: 'imports', mode: 'block', files: ['src/'], except: ['src/models/'],
  forbid: ['pg'], reason: 'Only models may import pg.', fix: 'Use the user model.',
};
fs.cpSync(new URL('./fixtures/rules-project/', import.meta.url), root, { recursive: true });
fs.mkdirSync(path.join(root, '.ai'));
fs.mkdirSync(path.join(root, '.nativ'));
const setRules = (rules) => fs.writeFileSync(path.join(root, '.nativ/config.json'), JSON.stringify({ rules }));
const write = (name, text) => fs.writeFileSync(path.join(root, name), text);
const violation = "import { Pool } from 'pg';";
const clean = 'export const size = 1;';
const shrink = (targets = [file]) => shrinkBaseline(root, targets, 'task-1');
const lastLine = () => readBaselineHistory(root).at(-1);

console.log('--- Baseline shrink ---');
setRules([rule]);
write(file, violation);
write(other, clean);
const hit = runProjectRules(root, { targets: [file] }).open[0];
const entry = { rule: rule.id, file, what: hit.what, text: hit.text, at: '2026-01-01T00:00:00.000Z', by: 'Owner' };
saveBaseline(root, () => [entry]);
assert.equal(lastLine().reason, 'accept');
assert.deepEqual(lastLine().byRule, { [rule.id]: 1 });
assert.deepEqual(lastLine().byModule, { '(project)': 1 });

// A fixed violation leaves the baseline, without anyone approving it.
write(file, clean);
const removed = await shrink();
assert.deepEqual(removed.map((e) => e.file), [file]);
assert.deepEqual(loadBaseline(root), []);
assert.equal(lastLine().reason, 'shrink');
assert.equal(lastLine().taskId, 'task-1');
assert.deepEqual(lastLine().byModule, { '(project)': 0 });

// A new violation is never added by a shrink.
write(file, violation);
assert.deepEqual(await shrink(), []);
assert.deepEqual(loadBaseline(root), []);
assert.equal(readBaselineHistory(root).length, 2);

// A rule that is off, or missing from the config, keeps its entries.
saveBaseline(root, () => [entry]);
write(file, clean);
setRules([{ ...rule, mode: 'off' }]);
assert.deepEqual(await shrink(), []);
setRules([]);
assert.deepEqual(await shrink(), []);
assert.deepEqual(loadBaseline(root), [entry]);

// A file too large to read keeps its entries.
setRules([rule]);
write(file, `${violation}\n${'x'.repeat(513 * 1024)}`);
assert.deepEqual(await shrink(), []);
assert.deepEqual(loadBaseline(root), [entry]);

// A run that fails changes nothing.
fs.writeFileSync(baselinePath(root), '{');
await assert.rejects(shrink(), /rules-baseline/);
assert.equal(fs.readFileSync(baselinePath(root), 'utf8'), '{');

// No baseline file: nothing to shrink, and none is created.
fs.rmSync(baselinePath(root));
assert.deepEqual(await shrink(), []);
assert.equal(fs.existsSync(baselinePath(root)), false);

// A broken history line is skipped; the readable lines stay.
const history = path.join(path.dirname(baselinePath(root)), 'baseline-history.jsonl');
fs.appendFileSync(history, 'not json\n');
assert.ok(readBaselineHistory(root).every((line) => typeof line.reason === 'string'));
assert.ok(readBaselineHistory(root).length >= 2);

// Identical accepted violations: each fixed one leaves exactly one entry, the rest stay.
const acceptAll = (open) => saveBaseline(root, () => open.map((h) => ({
  rule: rule.id, file, what: h.what, text: h.text, at: '2026-01-01T00:00:00.000Z', by: 'Owner',
})));
const openIn = (code) => {
  saveBaseline(root, () => []);
  write(file, code);
  return runProjectRules(root, { targets: [file] }).open;
};

console.log('--- Identical entries ---');
const pair = `${violation}\n${violation}`;
acceptAll(openIn(pair));
assert.equal(loadBaseline(root).length, 2);
write(file, violation);
assert.equal((await shrink()).length, 1);
assert.equal(loadBaseline(root).length, 1);
assert.deepEqual(runProjectRules(root, { targets: [file] }).open, []);

acceptAll(openIn(pair));
write(file, clean);
assert.equal((await shrink()).length, 2);
assert.deepEqual(loadBaseline(root), []);

const triple = `${violation}\n${violation}\n${violation}`;
acceptAll(openIn(triple));
assert.equal(loadBaseline(root).length, 3);
write(file, pair);
assert.equal((await shrink()).length, 1);
assert.equal(loadBaseline(root).length, 2);
assert.deepEqual(runProjectRules(root, { targets: [file] }).open, []);

// The history counts the baseline per module when the project has a module map.
const entryIn = (name) => ({
  rule: rule.id, file: name, what: 'pg', text: violation, at: '2026-01-01T00:00:00.000Z', by: 'Owner',
});
const mapFile = statePath(resolveState(root), 'moduleMap');
const captureStderr = (run) => {
  const chunks = [];
  const original = process.stderr.write;
  process.stderr.write = (chunk) => {
    chunks.push(String(chunk));
    return true;
  };
  try {
    run();
  } finally {
    process.stderr.write = original;
  }
  return chunks.join('');
};

console.log('--- Module history ---');
fs.mkdirSync(path.dirname(mapFile), { recursive: true });
fs.writeFileSync(mapFile, JSON.stringify({
  version: 1, layout: 'modular-monolith', modules: { services: { owns: ['src/services/**'], mayImport: '*' } },
}));
saveBaseline(root, () => []);
saveBaseline(root, () => [entryIn(file), entryIn('src/loose/other.ts')]);
assert.deepEqual(lastLine().byModule, { services: 1, '(none)': 1 });

fs.rmSync(mapFile);
saveBaseline(root, () => []);
saveBaseline(root, () => [entryIn(file)]);
assert.deepEqual(lastLine().byModule, { '(project)': 1 });

fs.writeFileSync(mapFile, JSON.stringify({ version: 2 }));
saveBaseline(root, () => []);
const stderr = captureStderr(() => saveBaseline(root, () => [entryIn(file)]));
assert.equal(loadBaseline(root).length, 1);
assert.deepEqual(lastLine().byModule, { '(project)': 1 });
assert.equal(stderr.split('\n').filter(Boolean).length, 1);
assert.match(stderr, /Invalid module map, baseline history counts under \(project\)/);
fs.rmSync(mapFile);

// Only the saveBaseline callers may write the baseline; the shrink path only removes.
const sources = execFileSync('git', ['ls-files', '--', 'src'], { cwd: repo, encoding: 'utf8' })
  .split('\n')
  .filter((name) => name.endsWith('.ts'))
  .filter((name) => fs.readFileSync(path.join(repo, name), 'utf8').includes('saveBaseline('));
assert.deepEqual(sources.sort(), [
  'src/core/rules/engine.ts',
  'src/core/rules/rule-baseline.ts',
  'src/core/rules/run-rules.ts',
]);

console.log('Baseline shrink passed');
