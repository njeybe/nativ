// Journey proofs go stale when the feature map entry, the journey or the covered code changes.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { criterionFingerprint } from '../dist/core/acceptance/fingerprint.js';
import { currentProof } from '../dist/core/acceptance/proof-view.js';

const tmpBase = fs.realpathSync(os.tmpdir());
process.env.GIT_CEILING_DIRECTORIES = tmpBase;
const made = [];

function project(files) {
  const dir = fs.mkdtempSync(path.join(tmpBase, 'nativ-journey-stale-'));
  made.push(dir);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

const unitTask = () => ({
  acceptanceCriteria: ['AC-01: Works'],
  targetFiles: ['a.txt'],
  acceptanceMap: {
    criteria: { 'AC-01': { evidence: [{ check: 'unit' }] } },
    checks: { unit: { run: 'node t.js', kind: 'unit', files: ['a.txt'] } },
  },
});

const journeyTask = (feature = 'login') => ({
  id: 'task-1',
  acceptanceCriteria: ['AC-01: Log in'],
  targetFiles: [],
  acceptanceMap: {
    criteria: { 'AC-01': { evidence: [{ check: 'j' }] } },
    checks: {
      j: {
        run: 'node j.js', kind: 'journey', files: ['j.js'],
        journey: { feature, driver: 'web' },
      },
    },
  },
});

const featureMap = (over = {}) => ({
  version: 1,
  features: { login: { code: ['src/login.js'], reach: { kind: 'web', path: '/login' }, ...over } },
});

try {
  // Hash taken from the code before journeys existed.
  const plain = project({ 'a.txt': 'a\n' });
  assert.equal(
    criterionFingerprint(plain, unitTask(), 'AC-01'),
    'efd314ce7a04d8d64400fb22d8c8936c001fbebe8d27fbbb018e617ddbeba560',
  );
  assert.equal(
    criterionFingerprint(plain, unitTask(), 'AC-01', featureMap()),
    criterionFingerprint(plain, unitTask(), 'AC-01'),
  );

  const root = project({ 'j.js': 'one', 'src/login.js': 'v1' });
  const base = criterionFingerprint(root, journeyTask(), 'AC-01', featureMap());
  assert.equal(criterionFingerprint(root, journeyTask(), 'AC-01', featureMap()), base);

  const entry = criterionFingerprint(root, journeyTask(), 'AC-01', featureMap({ reach: { kind: 'web', path: '/in' } }));
  assert.notEqual(entry, base, 'a changed map entry');

  const driver = journeyTask();
  driver.acceptanceMap.checks.j.journey.driver = 'api';
  assert.notEqual(criterionFingerprint(root, driver, 'AC-01', featureMap()), base, 'a changed journey');

  fs.writeFileSync(path.join(root, 'j.js'), 'two');
  assert.notEqual(criterionFingerprint(root, journeyTask(), 'AC-01', featureMap()), base, 'journey file');
  fs.writeFileSync(path.join(root, 'j.js'), 'one');
  assert.equal(criterionFingerprint(root, journeyTask(), 'AC-01', featureMap()), base);

  fs.writeFileSync(path.join(root, 'src/login.js'), 'v2');
  assert.notEqual(criterionFingerprint(root, journeyTask(), 'AC-01', featureMap()), base, 'feature code');

  // A feature that left the map is missing, with a plain reason.
  const task = journeyTask('checkout');
  const plan = {
    version: '1.0.0', projectName: 'stale', lastUpdated: new Date().toISOString(),
    overallStatus: 'in_progress', activeMilestoneId: 'm1', featureMap: featureMap(),
    milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [task] }],
  };
  fs.mkdirSync(path.join(root, '.ai'), { recursive: true });
  fs.writeFileSync(path.join(root, '.ai', 'master_plan.json'), JSON.stringify(plan));
  const [view] = currentProof(root, task).criteria;
  assert.equal(view.outcome, 'missing');
  assert.equal(view.reason, 'feature checkout is not in the feature map');
  assert.equal(view.artifacts, undefined);
  console.log('journey stale: ok');
} finally {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
}
