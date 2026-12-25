import assert from 'node:assert/strict';
import { parseSettings, SETTINGS_DEFAULTS } from '../dist/core/settings/schema.js';

console.log('--- Journey settings ---');
const defaults = parseSettings({});
assert.deepEqual(defaults.journeys.drivers, {});
assert.deepEqual(defaults.journeys.limits, {
  screenshotBytes: 2097152,
  recordingBytes: 10485760,
  logBytes: 524288,
  totalBytes: 26214400,
});
assert.deepEqual(defaults.journeys, SETTINGS_DEFAULTS.journeys);
assert.equal(defaults.acceptance.mode, 'warn');
assert.equal(defaults.checks.timeoutSeconds, 120);

const set = parseSettings({
  journeys: {
    drivers: { web: { start: 'npm run dev', health: '/' }, api: { readyMs: 5000 } },
    limits: { logBytes: 1000 },
  },
});
assert.deepEqual(set.journeys.drivers.web, { readyMs: 30000, start: 'npm run dev', health: '/' });
assert.deepEqual(set.journeys.drivers.api, { readyMs: 5000 });
assert.equal(set.journeys.limits.logBytes, 1000);
assert.equal(set.journeys.limits.totalBytes, 26214400);

function fails(config, name) {
  assert.throws(() => parseSettings(config), (e) => e.message.includes(name), name);
}
fails({ journeys: 3 }, 'journeys');
fails({ journeys: { limits: { screenshotBytes: -1 } } }, 'journeys.limits.screenshotBytes');
fails({ journeys: { limits: { totalBytes: 1.5 } } }, 'journeys.limits.totalBytes');
fails({ journeys: { drivers: { web: { readyMs: 999 } } } }, 'journeys.drivers.web.readyMs');
fails({ journeys: { drivers: { api: { readyMs: 300001 } } } }, 'journeys.drivers.api.readyMs');
fails({ journeys: { drivers: { web: { start: 5 } } } }, 'journeys.drivers.web.start');
fails({ journeys: { drivers: { api: { health: '' } } } }, 'journeys.drivers.api.health');

console.log('Journey settings passed.');
