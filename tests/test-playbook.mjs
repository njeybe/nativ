// The project manager playbook names every role and the new plan verbs, and stays small.
import assert from 'node:assert/strict';
import { PM_PLAYBOOK } from '../dist/core/setup/pm-playbook.js';

for (const role of ['explorer', 'researcher', 'architect', 'worker', 'verifier', 'documenter']) {
  assert.ok(PM_PLAYBOOK.includes(`\`${role}\``), `names ${role}`);
}
for (const text of ['nativ plan edit', 'nativ review', 'nativ plan propose', 'nativ escalation resolve']) {
  assert.ok(PM_PLAYBOOK.includes(text), `names ${text}`);
}
assert.ok(!PM_PLAYBOOK.includes('plan approve'), 'no plan approve');
assert.ok(PM_PLAYBOOK.includes('## Talking to the human'), 'keeps the human section');
assert.ok(PM_PLAYBOOK.includes('suggest `/clear`'), 'suggests /clear after an archive');
assert.ok(PM_PLAYBOOK.includes('nativ run status'), 'names run status');
assert.ok(PM_PLAYBOOK.includes('nativ run --detach'), 'names run --detach');
assert.ok(Math.ceil(PM_PLAYBOOK.length / 4) <= 1500, 'playbook within budget');

// Delegation to specialists, and workers ask instead of delegating.
assert.ok(PM_PLAYBOOK.includes('"Implement <taskId>."'), 'delegation line');
assert.ok(PM_PLAYBOOK.includes('assignedSubagent'), 'delegation names the specialist');
assert.ok(PM_PLAYBOOK.includes('recommendedModel'), 'delegation names the model');
assert.ok(PM_PLAYBOOK.includes('nativ decide'), 'architect and review lines replaced');
assert.ok(PM_PLAYBOOK.includes('nativ escalation settle'), 'settle named');
import fs from 'node:fs';
import { CRITICAL_ITEMS } from '../dist/core/critical-list.js';
// The charter lists the nine items, rendered from critical-list.ts, in playbook and directive.
assert.equal(CRITICAL_ITEMS.length, 9);
import { directiveText } from '../dist/core/setup/directive.js';
const directive = directiveText();
CRITICAL_ITEMS.forEach((item, i) => {
  assert.ok(PM_PLAYBOOK.includes(`${i + 1}. ${item}`), `playbook charter item ${i + 1}`);
  assert.ok(directive.includes(item), `directive charter item ${i + 1}`);
});
assert.ok(PM_PLAYBOOK.includes('A usage limit is a wait'), 'usage limit is a wait');
const workerText = fs.readFileSync('templates/claude-agents/worker.md', 'utf8');
assert.ok(workerText.includes('never delegate'), 'worker never delegates');
assert.ok(workerText.includes('nativ task ask'), 'worker asks');
assert.ok(workerText.includes('nativ task next --task <taskId>'), 'worker asks for its own id');
assert.ok(workerText.includes('inside that folder'), 'worker stays in its worktree');
assert.ok(workerText.includes('never edit the main checkout'), 'worker never edits main');
const registry = fs.readdirSync('src/commands/registry').map((f) => fs.readFileSync(`src/commands/registry/${f}`, 'utf8')).join('\n');
for (const verb of ["['task', 'ask']", "['decide']", "['escalation', 'settle']"]) {
  assert.ok(registry.includes(`path: ${verb}`), `verb exists ${verb}`);
}
import os from 'node:os';
import path from 'node:path';
import { buildSessionContext } from '../dist/core/setup/session-context.js';

const MODEL_NAMES = /haiku|sonnet|opus/i;
const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const texts = {
  PM_PLAYBOOK,
  'templates/AGENTS.md': read('templates/AGENTS.md'),
  'templates/claude-agents/explorer.md': read('templates/claude-agents/explorer.md'),
  'templates/claude-agents/researcher.md': read('templates/claude-agents/researcher.md'),
};
// AGENTS.md is git-ignored here, so it only exists in some checkouts.
if (fs.existsSync(path.join(root, 'AGENTS.md'))) texts['AGENTS.md'] = read('AGENTS.md');
for (const [name, text] of Object.entries(texts)) assert.ok(!MODEL_NAMES.test(text), `no model names in ${name}`);

function project(config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-playbook-'));
  fs.mkdirSync(path.join(dir, '.ai'));
  fs.writeFileSync(path.join(dir, '.ai', 'master_plan.json'), JSON.stringify({ milestones: [] }));
  if (config) {
    fs.mkdirSync(path.join(dir, '.nativ'));
    fs.writeFileSync(path.join(dir, '.nativ', 'config.json'), JSON.stringify(config));
  }
  return dir;
}

const roles = ['architect', 'worker', 'explorer', 'researcher', 'verifier', 'documenter'];
const unset = buildSessionContext(project(null), {});
for (const r of roles) assert.match(unset, new RegExp(`^${r}: .*provider default`, 'm'), `${r} listed`);

const set = buildSessionContext(
  project({ roles: { worker: { provider: 'claude', model: 'm-x', effort: 'high' } } }),
  {},
);
assert.match(set, /^worker: claude, m-x, high$/m, 'worker values from config');

const bad = buildSessionContext(project({ roles: 'nope' }), {});
assert.match(bad, /Role models unavailable/, 'invalid settings named in one line');
assert.ok(bad.includes('## Working as Project Manager'), 'rest of output survives');
console.log('✔ playbook holds');
