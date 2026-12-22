import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

console.log('--- Starting Studio Workflow Tests ---');

const root = path.resolve('.');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

const REQUIRED_PATHS = [
  'studio/**',
  'src/commands/studio.ts',
  'src/commands/db.ts',
  'src/commands/registry.ts',
  'src/server/**',
  'scripts/build-studio.mjs',
  'scripts/check-studio-launch.mjs',
  '.github/workflows/studio.yml',
];

const REQUIRED_STEPS = [
  /^- run: npm ci$/,
  /^- run: npm ci$/,
  /^- run: npm run build$/,
  /^- run: npm run build-studio$/,
  /^- run: node scripts\/build-studio\.mjs --check$/,
  /^- run: node scripts\/check-studio-launch\.mjs$/,
];

// From the job's two-space key to the next two-space key or the end.
function cutJob(text, name) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line === `  ${name}:`);
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const length = rest.findIndex((line) => /^ {2}\S/.test(line));
  return (length === -1 ? rest : rest.slice(0, length)).join('\n');
}

function cutFilter(text, event) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line === `  ${event}:`);
  if (start === -1) return '';
  const rest = lines.slice(start + 1);
  const length = rest.findIndex((line) => /^ {0,2}\S/.test(line));
  const block = (length === -1 ? rest : rest.slice(0, length)).join('\n');
  return block.split('    paths:')[1] ?? '';
}

function stepProblems(job) {
  const runs = job.split('\n').map((line) => line.trim()).filter((line) => line.startsWith('- run:'));
  const problems = [];
  let from = 0;
  for (const step of REQUIRED_STEPS) {
    const at = runs.findIndex((line, i) => i >= from && step.test(line));
    if (at === -1) {
      problems.push(`launch-windows step missing or out of order: ${step}`);
      break;
    }
    from = at + 1;
  }
  return problems;
}

export function workflowProblems(rawText) {
  const text = rawText.replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n');
  const problems = [];
  for (const event of ['push', 'pull_request']) {
    const filter = cutFilter(text, event).split('\n').map((line) => line.trim());
    for (const entry of REQUIRED_PATHS) {
      if (!filter.includes(`- '${entry}'`)) problems.push(`${event} paths lack ${entry}`);
    }
  }
  const job = cutJob(text, 'launch-windows');
  if (job === null) return [...problems, 'launch-windows job is missing'];
  if (!/^ {4}runs-on: windows-latest\s*$/m.test(job)) problems.push('runs-on is not windows-latest');
  if (!/^ {4}timeout-minutes: 20\s*$/m.test(job)) problems.push('timeout-minutes is not 20');
  if (/continue-on-error/.test(job)) problems.push('launch-windows uses continue-on-error');
  if (/^ {4}if:/m.test(job)) problems.push('launch-windows has a job-level if');
  return [...problems, ...stepProblems(job)];
}

const workflow = read('.github/workflows/studio.yml');

assert.deepEqual(workflowProblems(workflow), [], 'the real workflow has no problems');

function breaks(label, edit, expected) {
  const edited = edit(workflow);
  assert.notEqual(edited, workflow, `${label}: the edit changed nothing`);
  const problems = workflowProblems(edited);
  assert.ok(problems.some((p) => p.includes(expected)), `${label}: got ${JSON.stringify(problems)}`);
}

const windowsJob = cutJob(workflow, 'launch-windows');

breaks('ubuntu runner', (t) => t.replace(
  'launch-windows:\n    runs-on: windows-latest', 'launch-windows:\n    runs-on: ubuntu-latest'),
'runs-on');
breaks('launch step removed', (t) => t.replace(
  windowsJob, windowsJob.replace(/\n {6}- run: node scripts\/check-studio-launch\.mjs\s*$/, '\n')),
'step missing');
breaks('other timeout', (t) => t.replace(
  windowsJob, windowsJob.replace('timeout-minutes: 20', 'timeout-minutes: 30')), 'timeout-minutes');
breaks('continue-on-error', (t) => t.replace(
  windowsJob, windowsJob.replace('timeout-minutes: 20', 'timeout-minutes: 20\n    continue-on-error: true')),
'continue-on-error');
breaks('job-level if', (t) => t.replace(
  windowsJob, windowsJob.replace('timeout-minutes: 20', "timeout-minutes: 20\n    if: github.event_name == 'push'")),
'job-level if');
breaks('path missing from push only', (t) => t.replace("      - 'src/server/**'\n", ''), 'push paths lack');
const pull = workflow.indexOf('  pull_request:');
breaks('path missing from pull_request only', (t) => t.slice(0, pull)
  + t.slice(pull).replace("      - 'src/server/**'\n", ''), 'pull_request paths lack');
breaks('path commented out in push only', (t) => t.replace(
  "      - 'src/server/**'\n", "      # - 'src/server/**'\n"), 'push paths lack');
breaks('runs-on commented out', (t) => t.replace(
  '    runs-on: windows-latest', '    # runs-on: windows-latest'), 'runs-on');
breaks('timeout commented out', (t) => t.replace(
  windowsJob, windowsJob.replace('timeout-minutes: 20', '# timeout-minutes: 20')), 'timeout-minutes');
breaks('launch step commented out', (t) => t.replace(
  windowsJob, windowsJob.replace('- run: node scripts/check-studio-launch.mjs',
    '# - run: node scripts/check-studio-launch.mjs')), 'step missing');
const commented = workflow.replace(
  windowsJob, windowsJob.replace('timeout-minutes: 20', 'timeout-minutes: 20\n    # continue-on-error is banned'));
assert.notEqual(commented, workflow, 'the comment edit changed nothing');
assert.deepEqual(workflowProblems(commented), [], 'a comment alone gives no problem');
breaks('job removed', (t) => t.replace(windowsJob, '').replace('  launch-windows:\n', ''), 'job is missing');

// The launch check must wait for the killed process and retry the folder cleanup.
const launch = read('scripts/check-studio-launch.mjs');
assert.match(launch, /^const CLOSE_TIMEOUT_MS = 5_000;$/m, 'CLOSE_TIMEOUT_MS is 5_000');
const kill = launch.slice(launch.indexOf('function killAndWaitForExit'));
assert.ok(kill.indexOf("child.once('exit'") < kill.indexOf("child.kill('SIGKILL')"),
  'the kill waits for the exit event');
const lastRm = launch.slice(launch.lastIndexOf('fs.rmSync'));
assert.match(lastRm, /maxRetries/, 'the final rmSync has maxRetries');

console.log('Studio workflow tests passed');
