// A task that changes screen files without a journey check gets one warning, never a block.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { missingJourneyWarning } from '../dist/app/journey-warning.js';
import { addTask } from '../dist/app/task-add.js';

delete process.env.NATIV_ROLE;
delete process.env.NATIV_RUN_ID;
delete process.env.NATIV_AGENT_ID;

const WARNING = 'Task changes screen files but has no journey check. '
  + 'If it adds or changes a user action, add one with an acceptance map; '
  + 'if it changes only styles or text, ignore this.';
const journeyMap = { checks: { login: { run: 'node -e 0', kind: 'journey' } }, criteria: {} };
const unitMap = { checks: { unit: { run: 'node -e 0', kind: 'unit' } }, criteria: {} };

assert.equal(missingJourneyWarning(['src/Page.tsx'], undefined), WARNING);
assert.equal(missingJourneyWarning(['src/**/*.tsx'], undefined), WARNING);
assert.equal(missingJourneyWarning(['src/api/users.ts'], undefined), null);
assert.equal(missingJourneyWarning(['src/site.css'], undefined), null);
assert.equal(missingJourneyWarning(['src/Page.test.tsx'], undefined), null);
assert.equal(missingJourneyWarning(['src/Page.tsx'], journeyMap), null);
assert.equal(missingJourneyWarning(['src/Page.tsx'], unitMap), WARNING);

function makeProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journey-warning-'));
  fs.mkdirSync(path.join(dir, '.ai'));
  spawnSync('git', ['init', '-q'], { cwd: dir });
  const plan = {
    version: '1.0.0', projectName: 'journey', lastUpdated: new Date().toISOString(),
    overallStatus: 'in_progress', activeMilestoneId: 'm1',
    milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [] }],
  };
  fs.writeFileSync(path.join(dir, '.ai', 'master_plan.json'), JSON.stringify(plan, null, 2));
  return dir;
}

function fakePlaywright(dir) {
  const pkg = path.join(dir, 'node_modules', '@playwright', 'test');
  fs.mkdirSync(pkg, { recursive: true });
  fs.writeFileSync(path.join(pkg, 'package.json'),
    JSON.stringify({ name: '@playwright/test', version: '0.0.0', main: 'index.js' }));
  fs.writeFileSync(path.join(pkg, 'index.js'), 'module.exports = {};\n');
}

// Adds a screen-file task and returns the result with every console.error line it printed.
async function addScreenTask(root) {
  const lines = [];
  const saved = console.error;
  console.error = (...args) => lines.push(args.join(' '));
  try {
    const result = await addTask(
      { title: 'Change page', root, options: { verify: 'npm run build', files: 'src/Page.tsx' } },
      { planCheck: () => null },
    );
    return { result, lines };
  } finally {
    console.error = saved;
  }
}

const withPlaywright = makeProject();
fakePlaywright(withPlaywright);
const warned = await addScreenTask(withPlaywright);
assert.equal(warned.result.ok, true, 'the task is still added');
assert.deepEqual(warned.lines, [`Warning: ${WARNING}`]);
const saved = JSON.parse(fs.readFileSync(path.join(withPlaywright, '.ai', 'master_plan.json'), 'utf8'));
assert.equal(saved.milestones[0].tasks.length, 1);

const withoutPlaywright = makeProject();
const quiet = await addScreenTask(withoutPlaywright);
assert.equal(quiet.result.ok, true);
assert.deepEqual(quiet.lines, []);

console.log('test-journey-warning: ok');
