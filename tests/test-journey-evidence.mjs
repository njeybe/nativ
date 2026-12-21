// nativ evidence lists a criterion's artifacts by path and size, and never reads their content.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { buildEvidence, renderEvidenceMarkdown } from '../dist/modules/app/index.js';
import { recordAttempt } from '../dist/core/acceptance/proof-store.js';
import { artifactKey } from '../dist/core/acceptance/journey-artifacts.js';

const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'nativ-journey-ev-'));
process.env.GIT_CEILING_DIRECTORIES = path.dirname(dir);
const MARK = 'PIXELBYTES-MARKER';
const task = (id, extra = {}) => ({
  id, title: `Title ${id}`, description: '', assignedSubagent: 'backend', dependencies: [],
  targetFiles: ['src/a.ts'], status: 'pending', verificationCommand: 'node -e 0', ...extra,
});
const mapped = {
  criteria: { 'AC-01': { evidence: [{ check: 'j' }] } },
  checks: { j: { run: 'node j.js', kind: 'journey', files: ['src/a.ts'], journey: { feature: 'login', driver: 'web' } } },
};
const plan = {
  version: '1.0.0', projectName: 'ev', lastUpdated: new Date().toISOString(),
  overallStatus: 'in_progress', activeMilestoneId: 'm1',
  milestones: [{
    id: 'm1', name: 'M', status: 'in_progress', tasks: [
      task('task-1', { acceptanceCriteria: ['AC-01: Log in'], acceptanceMap: mapped }),
      task('task-2', { acceptanceCriteria: ['AC-01: Plain'] }),
    ],
  }],
};
fs.mkdirSync(path.join(dir, '.ai'), { recursive: true });
fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
fs.writeFileSync(path.join(dir, '.ai/master_plan.json'), JSON.stringify(plan));
fs.writeFileSync(path.join(dir, 'src/a.ts'), 'export const a = 1;\n');
const sh = (cmd) => execSync(cmd, { cwd: dir, stdio: 'pipe' });
sh('git init -q -b main && git config user.email t@t && git config user.name t');
sh('git add -A && git commit -qm init');

const at = '2026-03-01T00:00:00Z';
const artifacts = [
  { check: 'j', kind: 'screenshot', file: 'failure-1.png', bytes: 48211 },
  { check: 'j', kind: 'console', file: 'console.json', bytes: 12 },
];
recordAttempt(dir, 'task-1', {
  at, source: 'verify', mode: 'warn',
  results: [{ id: 'AC-01', outcome: 'failed', reason: 'step failed', fingerprint: 'x' }],
  checks: [{ name: 'j', exitCode: 1, durationMs: 1, passed: 0, failed: 1, skipped: 0, summary: MARK, artifacts }],
});

const result = await buildEvidence({ dir, ids: ['task-1', 'task-2'] });
assert.ok(result.ok);
const [one, two] = result.pack.tasks;
const listed = one.criteria[0].artifacts;
assert.equal(listed.length, 2);
const shot = listed.find((a) => a.kind === 'screenshot');
assert.equal(shot.bytes, 48211);
assert.equal(shot.at, at);
assert.equal(shot.path, `proof-artifacts/task-1/${artifactKey(at)}/j/failure-1.png`);
assert.ok(!('artifacts' in two.criteria[0]));

const md = renderEvidenceMarkdown(result.pack);
assert.ok(md.includes(`${shot.path}`));
assert.ok(md.includes('48211 bytes'));
assert.ok(md.includes('console.json'));
assert.equal(md.split('Artifacts for').length, 2);

console.log('journey evidence ok');
fs.rmSync(dir, { recursive: true, force: true });
