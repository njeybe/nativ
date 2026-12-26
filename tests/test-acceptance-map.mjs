import assert from 'node:assert/strict';
import {
  checkAcceptanceMap, criterionId, kindSatisfies, loosensMap, MAP_LIMITS, parseCriterion, taskCriteria,
} from '../dist/modules/plan/index.js';

// Ids
for (const sep of [':', '.', ')', '-']) {
  const c = parseCriterion(`AC-03${sep} Lock the account`);
  assert.deepEqual(c, { id: 'AC-03', text: 'Lock the account' }, `separator ${sep}`);
}
assert.equal(parseCriterion('REQ-12: x').id, 'REQ-12');
const plain = parseCriterion('Lock the account');
assert.match(plain.id, /^AC-[0-9a-f]{6}$/);
assert.equal(plain.text, 'Lock the account');
assert.equal(criterionId('  Lock   the\taccount '), plain.id, 'extra spaces');
assert.notEqual(criterionId('Lock the accounts'), plain.id, 'text edit');
const ordered = taskCriteria({ acceptanceCriteria: ['one thing', 'two thing'] });
const swapped = taskCriteria({ acceptanceCriteria: ['two thing', 'one thing'] });
assert.deepEqual(ordered.map((c) => c.id), swapped.map((c) => c.id).reverse());
assert.deepEqual(taskCriteria({}), []);

// Map check
const valid = () => ({
  acceptanceCriteria: [
    'AC-01: Accepts valid credentials',
    'AC-03: Lock the account after five failed attempts',
    'AC-05: The error message is clear to a first-time user.',
  ],
  acceptanceMap: {
    checks: {
      login: {
        run: 'node --test tests/login.test.mjs',
        kind: 'integration',
        report: { format: 'junit', path: 'reports/login.xml' },
        files: ['tests/login.test.mjs'],
      },
    },
    criteria: {
      'AC-01': { evidence: [{ check: 'login', tests: ['accepts valid credentials'] }] },
      'AC-03': { evidence: [{ check: 'login', tests: ['locks'] }], hint: 'Add a test.' },
      'AC-05': { review: 'The error message is clear.' },
    },
  },
});
assert.deepEqual(checkAcceptanceMap(valid()), []);
assert.deepEqual(checkAcceptanceMap({ acceptanceCriteria: ['x'] }), []);

function problemsFor(edit) {
  const task = valid();
  edit(task);
  return checkAcceptanceMap(task);
}
function expect(edit, text) {
  const found = problemsFor(edit);
  assert.ok(found.some((p) => p.includes(text)), `${text} in ${JSON.stringify(found)}`);
}
expect((t) => { t.acceptanceMap.criteria['AC-09'] = { review: 'x' }; },
  'acceptanceMap.criteria.AC-09: no criterion has this id');
expect((t) => { t.acceptanceMap.criteria['AC-01'].evidence[0].check = 'nope'; },
  'acceptanceMap.criteria.AC-01.evidence[0].check: unknown check');
expect((t) => { t.acceptanceMap.criteria['AC-05'].evidence = [{ check: 'login' }]; },
  'acceptanceMap.criteria.AC-05: has both evidence and review');
expect((t) => { delete t.acceptanceMap.checks.login.report; },
  'acceptanceMap.checks.login.report: a integration check needs a report');
expect((t) => { t.acceptanceMap.checks.docs = { run: 'x', kind: 'docs' };
  t.acceptanceMap.criteria['AC-01'].evidence = [{ check: 'docs', tests: ['a'] }]; },
  'acceptanceMap.criteria.AC-01.evidence[0].tests: check "docs" has no report');
expect((t) => { t.acceptanceMap.checks.login.report.path = '/etc/x'; },
  'acceptanceMap.checks.login.report.path');
expect((t) => { t.acceptanceMap.checks.login.report.path = '../x.xml'; },
  'acceptanceMap.checks.login.report.path');
expect((t) => { t.acceptanceMap.checks.login.files = ['../a']; }, 'acceptanceMap.checks.login.files');
expect((t) => { for (let i = 0; i < 21; i++) t.acceptanceMap.checks[`c${i}`] = { run: 'x', kind: 'docs' }; },
  'acceptanceMap.checks: more than 20 checks');
expect((t) => { for (let i = 0; i < 51; i++) t.acceptanceMap.criteria[`AC-${100 + i}`] = { review: 'x' }; },
  'acceptanceMap.criteria: more than 50 criteria');
expect((t) => { t.acceptanceCriteria.push('AC-01 - again'); }, 'acceptanceCriteria: id AC-01');
expect((t) => { t.acceptanceMap.checks.login.run = ' '; }, 'acceptanceMap.checks.login.run');
expect((t) => { t.acceptanceMap.checks.login.kind = 'magic'; }, 'acceptanceMap.checks.login.kind');
expect((t) => { t.acceptanceMap.checks.login.report.format = 'xml'; },
  'acceptanceMap.checks.login.report.format');
expect((t) => { t.acceptanceMap.criteria['AC-01'].evidence[0].tests = []; },
  'acceptanceMap.criteria.AC-01.evidence[0].tests');
expect((t) => { t.acceptanceMap.criteria['AC-01'].evidence[0].tests = ['']; },
  'acceptanceMap.criteria.AC-01.evidence[0].tests');
expect((t) => { t.acceptanceMap.checks.login.seed = 'yes'; }, 'acceptanceMap.checks.login.seed');
expect((t) => { t.acceptanceMap.criteria['AC-01'].evidence[0].regression = 1; },
  'acceptanceMap.criteria.AC-01.evidence[0].regression');
expect((t) => { t.acceptanceMap.criteria['AC-01'].kind = 'huge'; }, 'acceptanceMap.criteria.AC-01.kind');
expect((t) => { t.acceptanceMap = { checks: {} }; }, 'acceptanceMap');
const withProp = (property, extra = {}) => {
  const check = { run: 'node --test', kind: 'property', report: { format: 'tap' }, ...extra };
  if (property !== undefined) check.property = property;
  return check;
};
expect((t) => { t.acceptanceMap.checks.prop = withProp({ tool: 'fast-check', runs: 200 }, { report: undefined }); },
  'acceptanceMap.checks.prop.report: a property check needs a report');
expect((t) => { t.acceptanceMap.checks.login.property = { runs: 200 }; },
  'acceptanceMap.checks.login.property: only a property check');
expect((t) => { t.acceptanceMap.checks.prop = withProp('fast'); },
  'acceptanceMap.checks.prop.property: must be an object');
expect((t) => { t.acceptanceMap.checks.prop = withProp({ tool: 'x'.repeat(41) }); },
  'acceptanceMap.checks.prop.property.tool: must be a non-empty text of at most 40');
expect((t) => { t.acceptanceMap.checks.prop = withProp({ tool: ' ' }); },
  'acceptanceMap.checks.prop.property.tool');
for (const runs of [0, 1000001, 1.5, '100']) {
  expect((t) => { t.acceptanceMap.checks.prop = withProp({ runs }); },
    'acceptanceMap.checks.prop.property.runs: must be a whole number from 1 to 1000000');
}
assert.deepEqual(checkAcceptanceMap({
  ...valid(),
  acceptanceMap: {
    ...valid().acceptanceMap,
    checks: { ...valid().acceptanceMap.checks, prop: withProp({ tool: 'fast-check', runs: 1000000 }) },
  },
}), []);
assert.deepEqual(checkAcceptanceMap({
  ...valid(),
  acceptanceMap: {
    ...valid().acceptanceMap,
    checks: { ...valid().acceptanceMap.checks, prop: withProp(undefined) },
  },
}), [], 'a property check needs no settings');
assert.equal(MAP_LIMITS.maxChecks, 20);
assert.equal(MAP_LIMITS.maxCriteria, 50);

// kindSatisfies
assert.equal(kindSatisfies('unit', 'unit'), true);
assert.equal(kindSatisfies('integration', 'unit'), true);
assert.equal(kindSatisfies('unit', 'integration'), false);
assert.equal(kindSatisfies('static-config', 'integration'), false);
assert.equal(kindSatisfies('property', 'unit'), true);
assert.equal(kindSatisfies('property', 'property'), true);
assert.equal(kindSatisfies('property', 'integration'), false);
assert.equal(kindSatisfies('unit', 'property'), false);
assert.equal(kindSatisfies('integration', 'property'), false);

// Loosening
const base = () => {
  const map = valid().acceptanceMap;
  map.criteria['AC-01'].evidence[0].regression = true;
  map.criteria['AC-01'].kind = 'integration';
  return map;
};
function loosened(edit) {
  const after = base();
  edit(after);
  return loosensMap(base(), after);
}
assert.deepEqual(loosensMap(undefined, base()), []);
assert.equal(loosensMap(base(), undefined).length, 1);
assert.deepEqual(loosensMap(base(), base()), []);
assert.ok(loosened((m) => { delete m.criteria['AC-03']; }).length > 0, 'criterion removed');
assert.ok(loosened((m) => { m.criteria['AC-01'].evidence = [{ check: 'login', regression: true }]; })
  .some((r) => r.includes('accepts valid credentials')), 'tests text removed');
assert.ok(loosened((m) => { m.criteria['AC-03'].evidence = [{ check: 'other' }]; }).length > 0,
  'evidence entry removed');
assert.ok(loosened((m) => { delete m.criteria['AC-01'].evidence[0].regression; }).length > 0, 'regression');
assert.ok(loosened((m) => { delete m.criteria['AC-05'].review; m.criteria['AC-05'].hint = 'x'; }).length > 0,
  'review removed');
assert.ok(loosened((m) => { delete m.criteria['AC-01'].kind; }).length > 0, 'kind removed');
assert.ok(loosened((m) => { m.checks.login.run = 'true'; }).length > 0, 'run');
assert.ok(loosened((m) => { m.checks.login.report = { format: 'tap' }; }).length > 0, 'report');
assert.ok(loosened((m) => { m.checks.login.files = ['tests/other.mjs']; }).length > 0, 'files');
assert.ok(loosened((m) => {
  delete m.criteria['AC-03'].evidence;
  m.criteria['AC-03'].review = 'Looks fine.';
}).some((r) => r.includes('review')), 'evidence to review');

// Property runs and kind
const propertyMap = (property, kind = 'property') => {
  const map = base();
  map.checks.prop = withProp(property, { kind });
  return map;
};
assert.deepEqual(loosensMap(propertyMap({ runs: 200 }), propertyMap({ runs: 300 })), [],
  'more runs is not loosening');
assert.deepEqual(loosensMap(propertyMap({ runs: 200 }), propertyMap({ runs: 200 })), []);
assert.ok(loosensMap(propertyMap({ runs: 200 }), propertyMap({ runs: 100 }))
  .includes('check prop: the property runs were lowered'), 'runs lowered');
assert.ok(loosensMap(propertyMap({ runs: 200 }), propertyMap({}))
  .includes('check prop: the property runs were removed'), 'runs removed');
assert.ok(loosensMap(propertyMap({ runs: 200 }), propertyMap({ runs: 200 }, 'unit'))
  .includes('check prop: the kind was changed away from property'), 'kind changed away');
assert.deepEqual(loosensMap(propertyMap(undefined), propertyMap({ runs: 50 })), [],
  'runs set later is an addition');

// Pure additions
assert.deepEqual(loosened((m) => {
  m.checks.extra = { run: 'x', kind: 'docs' };
  m.checks.login.files.push('tests/more.mjs');
  m.criteria['AC-01'].evidence.push({ check: 'login', tests: ['more'] });
  m.criteria['AC-01'].evidence[0].tests.push('another');
  m.criteria['AC-07'] = { review: 'new' };
  m.criteria['AC-03'].hint = 'changed hint';
}), []);
console.log('acceptance-map: ok');
