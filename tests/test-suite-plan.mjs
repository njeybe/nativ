import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import {
  SOLO_SUITES, SOLO_WHEN_REGISTERED, parseRunnerArgs, pickShard, poolSize, suiteCommand,
} from './helpers/suite-plan.mjs';
import { SUITE_NAMES } from './run-all.mjs';

const GB = 1024 ** 3;

const tsx = suiteCommand({ name: 'x', runner: 'tsx', args: ['--strict'] });
assert.equal(tsx.cmd, process.execPath);
assert.deepEqual(tsx.args, ['--import', 'tsx', 'tests/test-x.mjs', '--strict']);
const node = suiteCommand({ name: 'y', runner: 'node' });
assert.deepEqual(node.args, ['tests/test-y.mjs']);

for (const name of SOLO_SUITES) assert.ok(SUITE_NAMES.includes(name), name);
assert.ok(Array.isArray(SOLO_WHEN_REGISTERED));

assert.equal(poolSize({ totalMemBytes: 100 * GB, cpus: 64 }), 8);
assert.equal(poolSize({ totalMemBytes: 0, cpus: 1 }), 1);
assert.equal(poolSize({ totalMemBytes: 8 * GB, cpus: 16 }), 4);
assert.equal(poolSize({ totalMemBytes: 100 * GB, cpus: 4 }), 3);
assert.equal(poolSize({ totalMemBytes: 1 * GB, cpus: 2, requested: 5 }), 5);
assert.equal(poolSize({ totalMemBytes: GB, cpus: 2, requested: 50 }), 8);

assert.deepEqual(parseRunnerArgs([], {}), {
  filter: undefined, serial: false, jobs: undefined, shard: undefined,
});
assert.deepEqual(parseRunnerArgs(['--shard', '2/4'], {}).shard, { index: 2, count: 4 });
for (const bad of ['0/4', '5/4', 'x', '1', '1/0', '1/2/3']) {
  assert.throws(() => parseRunnerArgs(['--shard', bad], {}), /--shard/, bad);
}
assert.throws(() => parseRunnerArgs(['--shard'], {}), /--shard/);

const positions = SUITE_NAMES.map((name, k) => k);
assert.equal(pickShard(positions, undefined), positions);
for (const count of [2, 4, 6]) {
  const shards = [];
  for (let index = 1; index <= count; index += 1) shards.push(pickShard(positions, { index, count }));
  const all = shards.flat().sort((a, b) => a - b);
  assert.deepEqual(all, positions, `n=${count} covers every suite once`);
  const sizes = shards.map((s) => s.length);
  assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, `n=${count} sizes ${sizes}`);
}
assert.equal(parseRunnerArgs(['studio'], {}).filter, 'studio');
assert.equal(parseRunnerArgs(['--serial'], {}).serial, true);
assert.equal(parseRunnerArgs(['--jobs', '3'], {}).jobs, 3);
assert.equal(parseRunnerArgs([], { NATIV_TEST_JOBS: '2' }).jobs, 2);
assert.throws(() => parseRunnerArgs(['--jobs', 'x'], {}), /--jobs/);
assert.throws(() => parseRunnerArgs(['--jobs'], {}), /--jobs/);
assert.throws(() => parseRunnerArgs(['--jobs', '0'], {}), /--jobs/);

// A typo in a task's check must fail the run, not pass as 0/0 suites.
const runner = path.join(import.meta.dirname, 'run-all.mjs');
const noSuite = 'no-such-suite-name';
const unmatched = spawnSync(process.execPath, [runner, noSuite], { encoding: 'utf8' });
assert.equal(unmatched.status, 1, 'a name that matches no suite exits 1');
assert.ok(unmatched.stderr.includes(noSuite), unmatched.stderr);
console.log('suite-plan tests passed');
