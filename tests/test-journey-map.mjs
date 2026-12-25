// The journey check kind: validation against the feature map, kind rules, and loosening.
import assert from 'node:assert/strict';
import { checkAcceptanceMap, kindSatisfies } from '../dist/core/acceptance-map/criteria.js';
import { loosensMap } from '../dist/core/acceptance-map/loosen.js';
import { checkPlanChange } from '../dist/core/plan-change-checks.js';

const criteria = ['AC-01: Locks the account'];
const features = { version: 1, features: { login: { code: ['src/'], reach: { kind: 'route', url: '/' } } } };
const journey = (extra = {}) => ({
  run: 'npx playwright test j.spec.mjs',
  kind: 'journey',
  report: { format: 'junit', path: 'reports/j.xml' },
  files: ['j.spec.mjs'],
  journey: { feature: 'login', driver: 'web' },
  ...extra,
});
const mapOf = (check) => ({
  checks: { lockout: check },
  criteria: { 'AC-01': { evidence: [{ check: 'lockout' }], kind: 'integration' } },
});
const withFeatures = (check, map) => checkAcceptanceMap(
  { acceptanceCriteria: criteria, acceptanceMap: mapOf(check) }, map,
);
const problems = (check) => withFeatures(check, features);

// A good journey passes; kinds follow the design.
assert.deepEqual(problems(journey()), []);
assert.equal(kindSatisfies('journey', 'integration'), true);
assert.equal(kindSatisfies('journey', 'unit'), true);
assert.equal(kindSatisfies('integration', 'journey'), false);

// Plain refusals.
assert.match(problems(journey({ journey: { feature: 'nope', driver: 'web' } })).join(';'), /"nope" is not in the feature map/);
assert.match(withFeatures(journey(), undefined).join(';'), /no feature map/);
const noReport = journey();
delete noReport.report;
assert.match(problems(noReport).join(';'), /needs a report/);
assert.match(problems(journey({ journey: { feature: 'login', driver: 'tv' } })).join(';'), /driver/);
const noJourney = journey();
delete noJourney.journey;
assert.match(problems(noJourney).join(';'), /needs a journey/);

// Plan edit uses the plan's feature map.
const task = {
  id: 'task-1', title: 't', description: '', assignedSubagent: 'backend', dependencies: [],
  targetFiles: ['a.ts'], status: 'pending', verificationCommand: 'true', acceptanceCriteria: criteria,
};
const plan = (featureMap) => ({
  version: '1.0.0', projectName: 'p', lastUpdated: 'x', overallStatus: 'in_progress', activeMilestoneId: 'm1',
  milestones: [{ id: 'm1', name: 'M', status: 'in_progress', tasks: [task] }],
  ...(featureMap ? { featureMap } : {}),
});
const edit = { acceptanceMap: mapOf(journey()) };
assert.deepEqual(checkPlanChange(plan(features), 'task-1', edit), { rewired: [] });
assert.match(checkPlanChange(plan(), 'task-1', edit), /no feature map/);

// Loosening.
const base = mapOf(journey());
assert.deepEqual(loosensMap(base, mapOf(journey({ files: ['j.spec.mjs', 'more.mjs'] }))), []);
for (const change of [
  { run: 'true' }, { report: { format: 'tap' } }, { files: [] }, { journey: { feature: 'login', driver: 'api' } },
]) {
  assert.equal(loosensMap(base, mapOf(journey(change))).length > 0, true, JSON.stringify(change));
}
const removed = { checks: {}, criteria: base.criteria };
assert.match(loosensMap(base, removed).join(';'), /journey check was removed/);
console.log('journey map: ok');
