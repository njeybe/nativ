// Checks that the architect, GEMINI and frontend/verifier guides teach the journey rules.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const architectTerms = [
  'journey', 'saved data', 'live database', 'nativ plan features features.json',
  'acceptance.mode', '@playwright/test',
];
const architectFiles = [
  'templates/claude-agents/architect.md',
  'plugin/agents/architect.md',
  'templates/GEMINI.md',
  'templates/dot-ai/subagents/architect.md',
];
for (const rel of architectFiles) {
  const text = read(rel);
  for (const term of architectTerms) {
    assert.ok(text.includes(term), `${rel} must mention "${term}"`);
  }
}

const frontend = read('templates/dot-ai/subagents/frontend.md');
for (const term of ['journey', 'nativ verify']) {
  assert.ok(frontend.includes(term), `frontend.md must mention "${term}"`);
}

const verifierTerms = ['screenshots', 'nativ evidence', 'Weak verification'];
for (const rel of ['templates/claude-agents/verifier.md', 'plugin/agents/verifier.md']) {
  const text = read(rel);
  for (const term of verifierTerms) {
    assert.ok(text.includes(term), `${rel} must mention "${term}"`);
  }
}
console.log('✔ journey guides teach the journey rules');
