import assert from 'node:assert/strict';
import { checkFeatureMap, loosensFeatureMap } from '../dist/modules/plan/index.js';

const good = () => ({
  version: 1,
  features: {
    login: { title: 'Log in', code: ['src/auth/**'], reach: { kind: 'web', path: '/login' } },
    orders: { code: ['src/orders/**'], reach: { kind: 'api', route: 'POST /orders' } },
    export: { code: ['src/cli/export.ts'], reach: { kind: 'cli', command: 'tool export' } },
  },
});

assert.deepEqual(checkFeatureMap(good()), []);

const bad = good();
bad.extra = 1;
bad.features.Bad_Id = { code: [], reach: { kind: 'web', path: 'login' } };
bad.features.unsafe = { code: ['../x', '/abs'], reach: { kind: 'api', route: 'orders' }, nope: 1 };
bad.features.nocmd = { code: ['a'], reach: { kind: 'cli' } };
bad.features.badkind = { code: ['a'], reach: { kind: 'ftp' } };
const paths = checkFeatureMap(bad).map((p) => p.path);
for (const expected of [
  'featureMap.extra',
  'featureMap.features.Bad_Id',
  'featureMap.features.Bad_Id.code',
  'featureMap.features.Bad_Id.reach.path',
  'featureMap.features.unsafe.code[0]',
  'featureMap.features.unsafe.code[1]',
  'featureMap.features.unsafe.reach.route',
  'featureMap.features.unsafe.nope',
  'featureMap.features.nocmd.reach.command',
  'featureMap.features.badkind.reach.kind',
]) {
  assert.ok(paths.includes(expected), `missing problem at ${expected}`);
}

const many = good();
many.features = Object.fromEntries(
  Array.from({ length: 101 }, (_, i) => [`f${i}`, good().features.login]),
);
assert.ok(checkFeatureMap(many).some((p) => p.message.includes('100')));
const longCode = good();
longCode.features.login.code = Array.from({ length: 21 }, (_, i) => `a${i}`);
assert.ok(checkFeatureMap(longCode).length > 0);
assert.equal(checkFeatureMap(null).length, 1);

// Loosening
assert.deepEqual(loosensFeatureMap(undefined, good()), []);
assert.deepEqual(loosensFeatureMap(good(), good()), []);
const grown = good();
grown.features.extra = good().features.login;
grown.features.login.code.push('more/**');
assert.deepEqual(loosensFeatureMap(good(), grown), []);
const removed = good();
delete removed.features.orders;
assert.equal(loosensFeatureMap(good(), removed).length, 1);
const shrunk = good();
shrunk.features.login.code = ['other'];
assert.equal(loosensFeatureMap(good(), shrunk).length, 1);
const moved = good();
moved.features.login.reach.path = '/signin';
assert.equal(loosensFeatureMap(good(), moved).length, 1);
console.log('feature map ok');
