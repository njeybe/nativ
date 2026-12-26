import { testHome } from './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import * as fc from 'fast-check';

import { claimConflict, targetsOverlap } from '../src/core/task-claims.js';
import { matchBaseline } from '../src/core/rules/rule-baseline.js';
import { parseCriterion } from '../src/core/acceptance-map/criteria.js';

const execFileAsync = promisify(execFile);
const helper = path.join(path.dirname(fileURLToPath(import.meta.url)), 'helpers', 'json-writer.mjs');
const DEFAULT_SEED = 20261226;

function envInteger(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback; // nativ-allow-fallback
  const value = Number(raw);
  if (!Number.isInteger(value)) throw new Error(`${name} must be an integer, got "${raw}".`);
  return value;
}

const seed = envInteger('NATIV_TEST_SEED', DEFAULT_SEED);
const runs = envInteger('NATIV_PROPERTY_RUNS', 200);
const writerRuns = Math.min(runs, 5);
const NOW = Date.parse('2026-12-26T12:00:00Z');

const segment = fc.stringMatching(/^[a-z][a-z0-9_]{0,5}$/);
const style = fc.record({ dot: fc.boolean(), back: fc.boolean(), trail: fc.boolean() });

function render(segs, options) {
  const sep = options.back ? '\\' : '/';
  const prefix = options.dot ? `.${sep}` : '';
  const suffix = options.trail ? sep : '';
  return prefix + segs.join(sep) + suffix;
}

const fileTarget = fc.tuple(fc.array(segment, { minLength: 1, maxLength: 4 }), style)
  .map(([segs, options]) => render(segs, { ...options, trail: false }));
const folderTarget = fc.tuple(fc.array(segment, { minLength: 1, maxLength: 4 }), style)
  .map(([segs, options]) => render(segs, { ...options, trail: true }));
const globTarget = fc.tuple(
  fc.array(segment, { minLength: 0, maxLength: 3 }),
  fc.constantFrom('*', '**/*.ts', '*.md', 'a?', '**'),
).map(([segs, glob]) => [...segs, glob].join('/'));
const anyTarget = fc.oneof(fileTarget, folderTarget, globTarget);

function checkTargetsOverlapSymmetry() {
  return fc.assert(fc.property(anyTarget, anyTarget, (a, b) => {
    assert.equal(targetsOverlap(a, b), targetsOverlap(b, a), `${a} vs ${b}`);
  }), { seed, numRuns: runs });
}

function checkFileOverlapsItsFolder() {
  const pair = fc.array(segment, { minLength: 2, maxLength: 4 }).chain((segs) => fc.tuple(
    fc.constant(segs),
    fc.integer({ min: 1, max: segs.length - 1 }),
    style,
    style,
  ));
  return fc.assert(fc.property(pair, ([segs, depth, fileStyle, folderStyle]) => {
    const file = render(segs, { ...fileStyle, trail: false });
    const folder = render(segs.slice(0, depth), { ...folderStyle, trail: true });
    assert.ok(targetsOverlap(file, folder), `${file} should overlap ${folder}`);
    assert.ok(targetsOverlap(folder, file), `${folder} should overlap ${file}`);
  }), { seed, numRuns: runs });
}

const idArb = fc.stringMatching(/^[a-z][a-z0-9-]{0,7}$/);

function checkClaimConflict() {
  const owners = fc.tuple(idArb, idArb).filter(([a, b]) => a !== b);
  const ages = fc.integer({ min: 0, max: 239 });
  return fc.assert(fc.property(owners, ages, ([owner, other], minutes) => {
    const task = {
      id: 'task-1',
      status: 'in_progress',
      claimedBy: owner,
      claimedAt: new Date(NOW - minutes * 60_000).toISOString(),
    };
    assert.equal(claimConflict(task, owner, NOW), null);
    assert.equal(typeof claimConflict(task, other, NOW), 'string');
  }), { seed, numRuns: runs });
}

const ruleName = 'NATIV-ARCH-001';
const hitArb = fc.record({
  file: fc.constantFrom('src/a.ts', 'src/b/c.ts', 'src/d.ts'),
  line: fc.integer({ min: 1, max: 500 }),
  message: fc.constant('forbidden import'),
  what: fc.constantFrom('pg', 'mysql2'),
  text: fc.constantFrom("import { x } from 'pg';", "import y from 'mysql2';", 'import z from "pg";'),
});
const entryOf = (hit) => ({
  rule: ruleName, file: hit.file, what: hit.what, text: hit.text, at: '2026-12-01T00:00:00Z',
});

function checkBaselineShiftInvariant() {
  const input = fc.tuple(fc.array(hitArb, { maxLength: 8 }), fc.integer({ min: -100, max: 100 }));
  return fc.assert(fc.property(input, ([hits, shift]) => {
    const accepted = hits.filter((_, index) => index % 2 === 0).map(entryOf);
    const shifted = hits.map((hit) => ({ ...hit, line: hit.line + shift }));
    const before = matchBaseline(ruleName, hits, accepted);
    const after = matchBaseline(ruleName, shifted, accepted);
    assert.equal(after.matched.length, before.matched.length);
    assert.equal(after.open.length, before.open.length);
    assert.equal(after.matched.length, accepted.length);
  }), { seed, numRuns: runs });
}

function checkBaselineSurplusOpen() {
  const input = fc.tuple(fc.integer({ min: 0, max: 5 }), fc.integer({ min: 1, max: 5 }), hitArb);
  return fc.assert(fc.property(input, ([n, extra, template]) => {
    const total = n + extra;
    const hits = Array.from({ length: total }, (_, index) => ({ ...template, line: index + 1 }));
    const entries = Array.from({ length: n }, () => entryOf(template));
    const result = matchBaseline(ruleName, hits, entries);
    assert.equal(result.matched.length, n);
    assert.equal(result.open.length, extra);
  }), { seed, numRuns: runs });
}

function checkBaselineNeverOverMatches() {
  const input = fc.tuple(fc.array(hitArb, { maxLength: 10 }), fc.array(hitArb, { maxLength: 10 }));
  return fc.assert(fc.property(input, ([hits, pool]) => {
    const entries = pool.map(entryOf);
    const result = matchBaseline(ruleName, hits, entries);
    assert.ok(result.matched.length <= entries.length);
    assert.equal(result.matched.length + result.open.length, hits.length);
  }), { seed, numRuns: runs });
}

const keyArb = fc.stringMatching(/^[a-z]{1,6}$/);

async function runWriter(file, keys) {
  await execFileAsync(process.execPath, [helper, file, JSON.stringify(keys)]);
}

async function checkConcurrentJsonWrites() {
  const writers = fc.array(fc.array(keyArb, { minLength: 1, maxLength: 5 }), { minLength: 2, maxLength: 4 });
  await fc.assert(fc.asyncProperty(writers, async (keysByWriter) => {
    const dir = fs.mkdtempSync(path.join(testHome, 'json-writers-'));
    const file = path.join(dir, 'state.json');
    const plans = keysByWriter.map((keys, index) => [...new Set(keys)].map((k) => `w${index}-${k}`));
    await Promise.all(plans.map((keys) => runWriter(file, keys)));
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const expected = plans.flat();
    assert.equal(Object.keys(data).length, expected.length);
    for (const key of expected) assert.equal(data[key], key);
  }), { seed, numRuns: writerRuns });
}

const labelArb = fc.stringMatching(/^[A-Z]{1,4}$/);
const numberArb = fc.integer({ min: 0, max: 999 });
const separatorArb = fc.constantFrom(':', '.', ')', '-');
const wordsArb = fc.array(fc.stringMatching(/^[a-z]{1,6}$/), { minLength: 1, maxLength: 6 });
const gapArb = fc.constantFrom(' ', '  ', '\t', '\n', ' \r\n ');
const optionalGapArb = fc.oneof(fc.constant(''), gapArb);

function joinWords(words, gaps) {
  return words.reduce((text, word, index) => text + (index === 0 ? '' : gaps[index - 1]) + word, '');
}

function checkCriterionIdWhitespace() {
  const withId = fc.tuple(
    labelArb,
    numberArb,
    separatorArb,
    wordsArb,
    fc.tuple(optionalGapArb, optionalGapArb, fc.array(gapArb, { minLength: 6, maxLength: 6 })),
    fc.tuple(gapArb, gapArb),
  ).map(([label, number, sep, words, [gapA, gapB, gaps], [lead, trail]]) => ({
    id: `${label}-${number}`,
    plain: `${label}-${number}${sep} ${words.join(' ')}`,
    variant: `${lead}${label}-${number}${gapA}${sep}${gapB}${joinWords(words, gaps)}${trail}`,
  }));
  const withoutId = fc.tuple(wordsArb, fc.array(gapArb, { minLength: 6, maxLength: 6 }), fc.tuple(gapArb, gapArb))
    .map(([words, gaps, [lead, trail]]) => ({
      plain: words.join(' '),
      variant: `${lead}${joinWords(words, gaps)}${trail}`,
    }));
  return fc.assert(fc.property(withId, withoutId, (id, free) => {
    assert.equal(parseCriterion(id.variant).id, id.id, id.variant);
    assert.equal(parseCriterion(id.variant).id, parseCriterion(id.plain).id, id.variant);
    assert.equal(parseCriterion(free.variant).id, parseCriterion(free.plain).id, free.variant);
  }), { seed, numRuns: runs });
}

async function main() {
  const started = Date.now();
  console.log(`--- Property invariants (seed ${seed}, ${runs} runs) ---`);
  checkTargetsOverlapSymmetry();
  checkFileOverlapsItsFolder();
  checkClaimConflict();
  checkBaselineShiftInvariant();
  checkBaselineSurplusOpen();
  checkBaselineNeverOverMatches();
  await checkConcurrentJsonWrites();
  checkCriterionIdWhitespace();
  const elapsed = (Date.now() - started) / 1000;
  console.log(`Property invariants took ${elapsed.toFixed(2)}s`);
  if (process.env.NATIV_PROPERTY_TIMING === '1') {
    assert.ok(elapsed < 10, `Property invariants took ${elapsed.toFixed(2)}s, limit is 10s.`);
  }
  console.log('Property invariants passed.');
}

await main();
