// Property-test failure reader: real fast-check and Hypothesis output, older wording, proptest.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPropertyFailure } from '../dist/core/acceptance/property-output.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = (name) => fs.readFileSync(path.join(root, 'tests/fixtures/property-output', name), 'utf8');

const FAST_CHECK = {
  tool: 'fast-check',
  failedAfter: 10,
  seed: 1834221,
  counterexample: '[[{"price":1}],[{"fixed":2}]]',
};
const HYPOTHESIS = { tool: 'hypothesis', counterexample: 'price=1, fixed=2,' };

// Real output captured with fast-check 5.0.1 (TAP reporter) and pytest + Hypothesis (JUnit).
assert.deepEqual(readPropertyFailure(fixture('fast-check.tap.txt')), FAST_CHECK);
assert.deepEqual(readPropertyFailure(fixture('fast-check.junit.xml')), FAST_CHECK);
assert.deepEqual(readPropertyFailure(fixture('hypothesis.txt')), HYPOTHESIS);
assert.deepEqual(readPropertyFailure(fixture('hypothesis.junit.xml')), HYPOTHESIS);

// Hypothesis prints no seed or count, so the keys must be absent, not undefined.
assert.equal('seed' in readPropertyFailure(fixture('hypothesis.txt')), false);
assert.equal('failedAfter' in readPropertyFailure(fixture('hypothesis.junit.xml')), false);

// Negative seed from fast-check.
const negativeSeed = 'Property failed after 3 tests\n{ seed: -77, path: "1", endOnFailure: true }\n'
  + 'Counterexample: 5\nShrunk 0 time(s)\n';
assert.deepEqual(readPropertyFailure(negativeSeed), {
  tool: 'fast-check', failedAfter: 3, seed: -77, counterexample: '5',
});

// Older Hypothesis wording, written from the same argument layout.
const older = 'E   Falsifying example: test_old(\nE       x=1,\nE       y=\'a\',\nE   )\n';
assert.deepEqual(readPropertyFailure(older), {
  tool: 'hypothesis', counterexample: "x=1, y='a',",
});

// proptest: written from the documented format; no real sample exists on this machine.
const proptest = "thread 'main' panicked\nTest failed: boom;\nminimal failing input: (1,\n  2)\n"
  + '\tsuccesses: 4\n\tlocal rejects: 0\n';
assert.deepEqual(readPropertyFailure(proptest), {
  tool: 'proptest', failedAfter: 5, counterexample: '(1, 2)',
});

// A counterexample longer than 500 characters is cut and ends with "...".
const long = `Property failed after 1 tests\nCounterexample: ${'x'.repeat(600)}\nShrunk 0 time(s)\n`;
const cut = readPropertyFailure(long).counterexample;
assert.equal(cut, `${'x'.repeat(500)}...`);

// Text without a property failure returns null.
assert.equal(readPropertyFailure('all 12 tests passed\n'), null);
assert.equal(readPropertyFailure(''), null);

// A 2 MB text with no match is read in under a second.
const big = 'a'.repeat(99) + '\n';
const bigText = big.repeat(Math.ceil((2 * 1024 * 1024) / big.length));
const started = performance.now();
assert.equal(readPropertyFailure(bigText), null);
const elapsed = performance.now() - started;
assert.ok(elapsed < 1000, `2 MB text took ${elapsed} ms`);

console.log('test-property-output: all checks passed');
