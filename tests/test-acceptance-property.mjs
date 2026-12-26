import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAcceptance } from '../dist/modules/gate/index.js';
import { writeSettings } from '../dist/core/settings/load.js';

process.env.NATIV_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'property-home-'));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'property-acceptance-'));
const put = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};

// Stands in for a property tool: a seeded generator that reads the two variables nativ sets.
// Mode "fail" prints TAP not ok; "late" prints ok and the failure on stderr, then exits 1.
const PROPERTY_CHECK = `
const [mode] = process.argv.slice(2);
const seed = Number(process.env.NATIV_TEST_SEED);
const runs = Number(process.env.NATIV_PROPERTY_RUNS);
if (!Number.isInteger(seed) || !Number.isInteger(runs)) {
  console.error('missing seed or runs');
  process.exit(2);
}
let state = seed >>> 0;
const next = () => {
  state = (Math.imul(state, 1103515245) + 12345) >>> 0;
  return state % 1000;
};
let failure = null;
for (let i = 1; i <= runs && !failure; i += 1) {
  const value = next();
  if (mode !== 'pass' && value < 5) failure = { after: i, value };
}
const name = 'AC-07 a cart total is never negative';
const failedText = [
  \`Property failed after \${failure?.after} tests\`,
  \`{ seed: \${seed}, path: "0", endOnFailure: true }\`,
  \`Counterexample: [\${failure?.value}]\`,
  'Shrunk 0 time(s)',
];
const tap = ['TAP version 13'];
if (failure && mode === 'fail') {
  tap.push(\`not ok 1 - \${name}\`, '  ---', '  error: |-', ...failedText.map((line) => \`    \${line}\`), '  ...');
} else {
  tap.push(\`ok 1 - \${name}\`);
}
tap.push('1..1');
console.log(tap.join('\\n'));
if (failure && mode === 'late') console.error(failedText.join('\\n'));
process.exit(failure && mode !== 'pass' ? 1 : 0);
`;

const NOT_A_PROPERTY = `
process.exit(process.env.NATIV_PROPERTY_RUNS || process.env.NATIV_TEST_SEED ? 1 : 0);
`;

function project() {
  const dir = tmp();
  put(dir, 'src/cart.js', 'export const total = 1;');
  put(dir, 'prop.mjs', PROPERTY_CHECK);
  put(dir, 'probe.mjs', NOT_A_PROPERTY);
  writeSettings(dir, { acceptance: { mode: 'block', propertyMinRuns: 100 } });
  return dir;
}

function propertyTask(mode, property) {
  return {
    id: 'task-prop',
    targetFiles: ['src/cart.js'],
    acceptanceCriteria: ['AC-07: A cart total is never negative'],
    acceptanceMap: {
      checks: {
        cart: {
          run: `node prop.mjs ${mode}`,
          kind: 'property',
          report: { format: 'tap' },
          ...(property ? { property } : {}),
        },
      },
      criteria: { 'AC-07': { evidence: [{ check: 'cart' }] } },
    },
  };
}

const options = (dir, seed) => ({ cwd: dir, configDir: dir, timeout: 30_000, seed });

// A failing property blocks and shows the rule id, the criterion, the seed and the input
const failing = project();
const failed = await runAcceptance(propertyTask('fail'), options(failing, 1834221));
assert.equal(failed.mode, 'block');
const [failedCriterion] = failed.results;
assert.equal(failedCriterion.id, 'AC-07');
assert.equal(failedCriterion.outcome, 'failed');
assert.match(
  failedCriterion.reason,
  /^NATIV-PROP-001 Property failed after \d+ of 100 runs \(seed 1834221\)\. Smallest failing input: \[\d+\]\. Rerun: NATIV_TEST_SEED=1834221 NATIV_PROPERTY_RUNS=100 node prop\.mjs fail$/,
);
assert.doesNotMatch(failedCriterion.reason, /\.\./, 'no double full stop');
assert.equal(failed.checks[0].property.failure.tool, 'fast-check');
assert.match(failed.checks[0].summary, /100 runs, seed 1834221/);

// The same seed gives the same result twice
const again = await runAcceptance(propertyTask('fail'), options(failing, 1834221));
assert.equal(again.results[0].reason, failedCriterion.reason);
assert.deepEqual(again.checks[0].property, failed.checks[0].property);

// A passing property records its seed, its run count and its tool
const passingTask = propertyTask('pass', { tool: 'fast-check', runs: 150 });
const passing = await runAcceptance(passingTask, options(project(), 7));
assert.equal(passing.results[0].outcome, 'passed');
assert.deepEqual(passing.checks[0].property, { tool: 'fast-check', seed: 7, runs: 150 });
assert.equal(passing.checks[0].property.minRuns, undefined, 'the minimum is not kept in the proof');
assert.match(passing.checks[0].summary, /150 runs, seed 7/);

// Fewer runs than the project minimum is missing, and the minimum is named
const short = await runAcceptance(propertyTask('pass', { runs: 50 }), options(project(), 7));
assert.equal(short.mode, 'block');
assert.equal(short.results[0].outcome, 'missing');
assert.equal(short.results[0].reason, 'Check cart ran 50 generated inputs; this project needs at least 100.');
assert.equal(short.results[0].next, 'Set property.runs of check cart to 100 or more, then run it again.');
assert.equal(short.counts.verified, 0);

// An ok test whose command exits non-zero stays failed, with the failure from stderr
const late = await runAcceptance(propertyTask('late'), options(project(), 1834221));
assert.equal(late.results[0].outcome, 'failed');
assert.match(late.results[0].reason, /^NATIV-PROP-001 Property failed after \d+ of 100 runs \(seed 1834221\)/);

// Checks of other kinds get no property variables
const probe = {
  id: 'task-probe',
  targetFiles: ['src/cart.js'],
  acceptanceCriteria: ['AC-01: Probe runs'],
  acceptanceMap: {
    checks: { probe: { run: 'node probe.mjs', kind: 'probe' } },
    criteria: { 'AC-01': { evidence: [{ check: 'probe' }] } },
  },
};
const probed = await runAcceptance(probe, options(project(), 5));
assert.equal(probed.results[0].outcome, 'passed');
assert.equal(probed.checks[0].property, undefined);
assert.equal(probed.checks[0].seed, undefined);

console.log('acceptance property checks: ok');
