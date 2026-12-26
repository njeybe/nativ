// Owner-facing wording: workers, the architect and the project manager are told to write for a business
// owner, and the plain-words fields are named where requests and finished work are reported.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PM_PLAYBOOK } from '../dist/core/setup/pm-playbook.js';
import { NATIVE_SYSTEM_PROMPT } from '../dist/runner/native-engine.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const OWNER = 'business owner';

const workerFiles = ['templates/claude-agents/worker.md', 'plugin/agents/worker.md'];
const architectFiles = ['templates/claude-agents/architect.md', 'plugin/agents/architect.md'];

for (const rel of [...workerFiles, ...architectFiles]) {
  assert.ok(read(rel).includes(OWNER), `${rel} writes for a business owner`);
  assert.ok(read(rel).includes('--explain'), `${rel} names --explain`);
}
for (const rel of workerFiles) {
  assert.ok(read(rel).includes('--result'), `${rel} names --result`);
  assert.ok(read(rel).includes('--problem'), `${rel} names --problem`);
}
for (const rel of architectFiles) {
  assert.ok(read(rel).includes('--outcome'), `${rel} names --outcome`);
}

assert.ok(PM_PLAYBOOK.includes(OWNER), 'project manager writes for a business owner');
assert.ok(PM_PLAYBOOK.includes('--outcome'), 'project manager names --outcome');
const cardOrder = ['the question', 'if yes', 'if no', 'the risk', 'your advice', 'a command only at the end'];
const positions = cardOrder.map((part) => PM_PLAYBOOK.indexOf(part));
positions.forEach((at, i) => assert.ok(at >= 0, `card names ${cardOrder[i]}`));
assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'card parts run question, yes, no, risk, advice, command');

assert.ok(NATIVE_SYSTEM_PROMPT.includes(OWNER), 'worker engine writes for a business owner');
assert.ok(NATIVE_SYSTEM_PROMPT.includes('--result'), 'worker engine names --result');
assert.ok(NATIVE_SYSTEM_PROMPT.includes('--problem'), 'worker engine names --problem');

console.log('✔ owner-facing wording is in every role, plugin copy and card');
