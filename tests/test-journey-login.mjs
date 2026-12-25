// The login lockout journey runs through the real gate: it fails without the lockout and passes with it.
import './helpers/test-home.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { completeTask } from '../dist/app/task-complete.js';
import { loadProof } from '../dist/modules/gate/index.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = path.join(repo, 'tests', 'fixtures', 'journey-login');
const studioModules = path.join(repo, 'studio', 'node_modules');
// A private temp folder, so journey suites running in parallel cannot add folders to the check.
const tmpBase = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-login-tmp-')));
for (const name of ['TMPDIR', 'TEMP', 'TMP']) process.env[name] = tmpBase;
process.env.GIT_CEILING_DIRECTORIES = tmpBase;
process.env.NATIV_AGENT_ID = 'a1';

const FILES = ['app.mjs', 'playwright.config.mjs', 'journey.spec.mjs'];
const MARKER = `journey-marker-${process.pid}`;
const journeyDirs = () => fs.readdirSync(tmpBase).filter((n) => n.startsWith('nativ-journey-'));
const before = new Set(journeyDirs());

/** A temp git repo with the fixture. `lockout` false starts the app with NO_LOCKOUT=1. */
function project({ lockout, linkTool }) {
  const dir = fs.mkdtempSync(path.join(tmpBase, 'nativ-login-journey-'));
  for (const file of FILES) fs.copyFileSync(path.join(fixture, file), path.join(dir, file));
  const { task, featureMap } = JSON.parse(fs.readFileSync(path.join(fixture, 'task.json'), 'utf8'));
  const plan = {
    version: '1.0.0', projectName: 'journey-login', lastUpdated: new Date().toISOString(),
    overallStatus: 'in_progress', activeMilestoneId: 'm1', featureMap,
    milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [task] }],
  };
  const start = `${lockout ? '' : 'NO_LOCKOUT=1 '}node app.mjs ${MARKER}`;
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
  const dir = project({ lockout: true, linkTool: false });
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

// Without the lockout the journey fails with the failed step and a screenshot.
{
  const dir = project({ lockout: false, linkTool: true });
  const r = await complete(dir);
  assert.equal(r.ok, false, JSON.stringify(r).slice(0, 500));
  assert.equal(statusOf(dir), 'in_progress');
  const text = r.failure?.acceptanceText ?? '';
  assert.match(text, /AC-03 {2}failed/);
  assert.match(text, /locks the account after five wrong passwords" failed: expect\(locator\)/);
  assert.match(text, /Screenshot: proof-artifacts\/task-1\/.+\/lockout\/failure-1\.png/);
  assert.match(text, /Next: Make the fifth wrong password lock the account\./);
  assertNothingLeft();
  console.log('  no lockout: the journey fails with the step and a screenshot, the task stays open');
}

// With the lockout the journey passes, the task completes and its artifacts are stored.
{
  const dir = project({ lockout: true, linkTool: true });
  const r = await complete(dir);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500));
  assert.equal(statusOf(dir), 'completed');
  const attempt = loadProof(dir, 'task-1').attempts.at(-1);
  assert.equal(attempt.results.find((x) => x.id === 'AC-03').outcome, 'passed');
  const kinds = attempt.checks[0].artifacts.map((a) => a.kind);
  for (const kind of ['screenshot', 'console', 'requests']) assert.ok(kinds.includes(kind), kind);
  assertNothingLeft();
  console.log('  with the lockout the journey passes, completes and keeps its artifacts');
}

fs.rmSync(tmpBase, { recursive: true, force: true });
console.log('journey login tests passed');
