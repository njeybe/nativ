// The items journey runs through the real gate: a broken save fails it and keeps the screenshot.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { completeTask } from '../dist/app/task-complete.js';
import { resolveState, statePath } from '../dist/modules/state/index.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = path.join(repo, 'tests', 'fixtures', 'journey-save');
const studioModules = path.join(repo, 'studio', 'node_modules');
// A private temp folder, so journey suites running in parallel cannot add folders to the check.
const tmpBase = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-save-tmp-')));
for (const name of ['TMPDIR', 'TEMP', 'TMP']) process.env[name] = tmpBase;
process.env.GIT_CEILING_DIRECTORIES = tmpBase;
process.env.NATIV_AGENT_ID = 'a1';

const FILES = [
  'app.mjs', 'reorder.mjs', 'reorder.test.mjs', 'playwright.config.mjs', 'journey.spec.mjs',
];
const MARKER = `journey-marker-${process.pid}`;
const journeyDirs = () => fs.readdirSync(tmpBase).filter((n) => n.startsWith('nativ-journey-'));
const before = new Set(journeyDirs());

/** A temp git repo with the fixture. `broken` true starts the app with BROKEN_SAVE=1. */
function project({ broken, linkTool }) {
  const dir = fs.mkdtempSync(path.join(tmpBase, 'nativ-save-journey-'));
  for (const file of FILES) fs.copyFileSync(path.join(fixture, file), path.join(dir, file));
  const { task, featureMap } = JSON.parse(fs.readFileSync(path.join(fixture, 'task.json'), 'utf8'));
  const plan = {
    version: '1.0.0', projectName: 'journey-save', lastUpdated: new Date().toISOString(),
    overallStatus: 'in_progress', activeMilestoneId: 'm1', featureMap,
    milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [task] }],
  };
  const start = `${broken ? 'BROKEN_SAVE=1 ' : ''}node app.mjs ${MARKER}`;
  const config = {
    acceptance: { mode: 'block' },
    journeys: { drivers: { web: { start, health: '/health', readyMs: 15000 } } },
  };
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  put('.ai/master_plan.json', JSON.stringify(plan));
  put('.nativ/config.json', JSON.stringify(config));
  put('.gitignore', 'node_modules\nreports\ntest-results\n');
  if (linkTool) fs.symlinkSync(studioModules, path.join(dir, 'node_modules'), 'dir');
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '-q');
  git('config', 'user.email', 't@t.t');
  git('config', 'user.name', 't');
  git('add', '-A');
  git('commit', '-qm', 'base');
  fs.appendFileSync(path.join(dir, 'app.mjs'), '// the task change\n');
  return dir;
}

const statusOf = (dir) => {
  const plan = JSON.parse(fs.readFileSync(path.join(dir, '.ai', 'master_plan.json'), 'utf8'));
  return plan.milestones[0].tasks[0].status;
};
const complete = (dir) => completeTask({ taskId: 'task-1', root: dir, isolation: 'none' });

function assertNothingLeft() {
  const fresh = journeyDirs().filter((n) => !before.has(n));
  assert.deepEqual(fresh, [], 'no journey temp folder is left');
  const found = spawnSync('pgrep', ['-f', MARKER], { encoding: 'utf8' });
  if (found.error) return;
  assert.equal(found.stdout.trim(), '', 'no app process is left');
}

function playwrightReady() {
  try {
    const require = createRequire(path.join(studioModules, 'noop.js'));
    require.resolve('@playwright/test');
    const { chromium } = require('playwright-core');
    return fs.existsSync(chromium.executablePath());
  } catch {
    return false;
  }
}

// Without the tool linked the journey is missing, with a plain install message.
{
  const dir = project({ broken: false, linkTool: false });
  const r = await complete(dir);
  assert.equal(r.ok, false);
  const text = JSON.stringify(r);
  assert.match(text, /Journeys need Playwright in this project\./);
  assert.match(text, /npm i -D @playwright\/test/);
  assert.match(text, /npx playwright install chromium/);
  assert.equal(statusOf(dir), 'in_progress');
  assertNothingLeft();
  console.log('  a missing Playwright gives the plain install message');
}

if (!playwrightReady()) {
  console.log('SKIP: Playwright is not installed (studio/node_modules or its browser is missing).');
  fs.rmSync(tmpBase, { recursive: true, force: true });
  process.exit(0);
}

// With the broken save the unit test passes, but the journey fails with the step and a screenshot.
{
  const dir = project({ broken: true, linkTool: true });
  const unit = spawnSync('node', ['--test', 'reorder.test.mjs'], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, BROKEN_SAVE: '1' },
  });
  assert.equal(unit.status, 0, unit.stdout);
  const r = await complete(dir);
  assert.equal(r.ok, false, JSON.stringify(r).slice(0, 500));
  assert.equal(statusOf(dir), 'in_progress');
  const text = r.failure?.acceptanceText ?? '';
  assert.match(text, /AC-01 {2}failed/);
  assert.match(text, /saves the new order after ArrowDown" failed: desktop width\./);
  const shot = /Screenshot: (proof-artifacts\/task-1\/.+\/reorder\/failure-1\.png)/.exec(text);
  assert.ok(shot, text);
  const stateDir = statePath(resolveState(dir), 'proofArtifacts');
  const file = path.join(stateDir, shot[1].replace(/^proof-artifacts\//, ''));
  assert.ok(fs.existsSync(file), file);
  assertNothingLeft();
  console.log('  a broken save: the unit test passes, the journey fails, the screenshot is kept');
}

// With the save fixed the journey passes and the task completes.
{
  const dir = project({ broken: false, linkTool: true });
  const r = await complete(dir);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500));
  assert.equal(statusOf(dir), 'completed');
  assertNothingLeft();
  console.log('  a saved order: the journey passes and the task completes');
}

fs.rmSync(tmpBase, { recursive: true, force: true });
console.log('journey save tests passed');
