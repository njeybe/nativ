import { testHome } from './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadBaseline, saveBaseline } from '../dist/core/rules/rule-baseline.js';
import { runProjectRules } from '../dist/core/rules/run-rules.js';
import { runTaskVerification } from '../dist/core/verifier.js';

const root = fs.mkdtempSync(path.join(testHome, 'baseline-'));
const file = 'src/services/user.ts';
const other = 'src/services/other.ts';
const rule = {
  id: 'NATIV-ARCH-001', check: 'imports', mode: 'block', files: ['src/'], except: ['src/models/'],
  forbid: ['pg'], reason: 'Only models may import pg.', fix: 'Use the user model.',
};
fs.cpSync(new URL('./fixtures/rules-project/', import.meta.url), root, { recursive: true });
fs.mkdirSync(path.join(root, '.ai'));
fs.mkdirSync(path.join(root, '.nativ'));
const baseline = path.join(root, '.nativ/rules-baseline.json');
fs.writeFileSync(path.join(root, '.nativ/config.json'), JSON.stringify({ rules: [rule] }));
const check = (options) => runProjectRules(root, options);
const verify = () => runTaskVerification({ targetFiles: [file], verificationCommand: '' }, { cwd: root });
const original = "import { Pool } from 'pg';";
const extra = "import { Client } from 'pg';";
const write = (code) => fs.writeFileSync(path.join(root, file), code);
assert.deepEqual(loadBaseline(root), []);
const blocked = await verify();
assert.equal(blocked.command, 'project rules');
assert.equal(blocked.skipped, false);
assert.equal(blocked.exitCode, 1);
assert.equal(fs.existsSync(baseline), false);

const { text, what } = check().open[0];
const entry = { rule: rule.id, file, text, what, at: new Date().toISOString(), by: 'Owner' };
saveBaseline(root, () => [entry]);
const bytes = fs.readFileSync(baseline);
write('\n'.repeat(20) + original);
assert.equal(check().rules[0].accepted, 1);
assert.equal(check().matched[0].hit.line, 21);
assert.equal((await verify()).success, true);
assert.deepEqual(fs.readFileSync(baseline), bytes);
for (const [lines, line] of [[[extra, original], 1], [[original, extra], 2]]) {
  write(lines.join('\n'));
  assert.deepEqual(check().open.map((hit) => hit.line), [line]);
}
write(extra);
assert.equal(check().rules[0].accepted, 1);
fs.writeFileSync(path.join(root, other), original);
assert.deepEqual(check().open.map((hit) => hit.file), [other]);
saveBaseline(root, (entries) => [...entries, entry]);
assert.deepEqual(check().stale, [entry]);
assert.deepEqual(check({ targets: [other] }).stale, []);
assert.deepEqual(check({ rules: [] }).stale, [entry, entry]);
assert.equal(check({ rules: [{ ...rule, mode: 'off' }] }), null);
assert.equal(check({ only: 'TEST-002' }), null);

for (const bad of ['{', '{"version":1,"entries":[{}]}']) {
  fs.writeFileSync(baseline, bad);
  assert.throws(() => saveBaseline(root, () => []), /rules-baseline/);
  assert.equal(fs.readFileSync(baseline, 'utf8'), bad);
}
fs.renameSync(baseline, baseline + '.invalid');
fs.mkdirSync(baseline);
const failed = await verify();
assert.equal(failed.success, false);
assert.match(failed.error, /Project rules could not run: .*rules-baseline.json.*Only the owner/);
console.log('Project rules baseline passed');
