import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runValidate } from '../dist/commands/validate.js';
import { planStore } from '../dist/modules/plan/index.js';

process.env.NATIV_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'feature-store-home-'));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'feature-store-'));
planStore.seedPlan(root, JSON.stringify({ overallStatus: 'pending', milestones: [] }));

const map = () => ({
  version: 1,
  features: {
    login: { code: ['src/auth/**'], reach: { kind: 'web', path: '/login' } },
    orders: { code: ['src/orders/**'], reach: { kind: 'api', route: 'POST /orders' } },
  },
});

// AC-01: an invalid map is refused with every problem and the plan is untouched
const before = fs.readFileSync(planStore.planStorePath(root), 'utf8');
const bad = map();
bad.extra = 1;
bad.features.login.reach.path = 'login';
const refused = await planStore.setFeatureMap(root, bad, 'owner');
assert.equal(refused.ok, false);
assert.match(refused.reason, /featureMap\.extra/);
assert.match(refused.reason, /featureMap\.features\.login\.reach\.path/);
assert.equal(fs.readFileSync(planStore.planStorePath(root), 'utf8'), before);

// AC-01: a valid map is stored with approval stamps
const stored = await planStore.setFeatureMap(root, map(), 'owner');
assert.deepEqual(stored, { ok: true, value: [] });
const saved = planStore.readPlan(root).featureMap;
assert.equal(saved.approvedBy, 'owner');
assert.ok(!Number.isNaN(Date.parse(saved.approvedAt)));
assert.deepEqual(Object.keys(saved.features), ['login', 'orders']);

// AC-02: a removed feature and a removed code path are reported
const smaller = map();
delete smaller.features.orders;
smaller.features.login.code = ['src/login/**'];
const loosened = await planStore.setFeatureMap(root, smaller, 'owner');
assert.equal(loosened.ok, true);
assert.equal(loosened.value.length, 2);
assert.ok(loosened.value.some((r) => r.includes('orders')));
assert.ok(loosened.value.some((r) => r.includes('src/auth/**')));

// AC-03: validate names a journey check whose feature is missing
const validate = async () => {
  const logged = [];
  const original = console.log;
  console.log = (text) => logged.push(String(text));
  try {
    await runValidate(root);
  } finally {
    console.log = original;
  }
  return logged.join('\n');
};
const task = {
  id: 'task-1', title: 't', description: 'd', assignedSubagent: 'backend', dependencies: [],
  targetFiles: [], status: 'pending', verificationCommand: 'true',
  acceptanceMap: {
    checks: { j: { kind: 'journey', run: 'true', journey: { feature: 'ghost', driver: 'cli' } } },
    criteria: {},
  },
};
await planStore.edit(root, (plan) => {
  plan.milestones.push({ id: 'm1', name: 'm', status: 'pending', tasks: [task] });
  return null;
});
assert.match(await validate(), /journey feature "ghost" is not in the feature map/);

// AC-03: a plan without a feature map prints nothing new
await planStore.edit(root, (plan) => {
  delete plan.featureMap;
  return null;
});
assert.doesNotMatch(await validate(), /Feature map|ghost/);
process.exitCode = 0; // runValidate sets it for the invalid-map cases
console.log('feature map store ok');
