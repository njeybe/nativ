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
  'scripts/check-studio-crash.mjs',
  'scripts/studio-launch-timing.mjs',
  '.github/workflows/studio.yml',
];

// Timings only: the step must run last in both jobs and never set continue-on-error.
const TIMING_STEP = /^- run: node scripts\/studio-launch-timing\.mjs --runs 3$/;

// dir is the step's working-directory value, or null for the repo root.
const REQUIRED_STEPS = [
  { run: /^- run: npm ci$/, dir: null },
  { run: /^- run: npm ci$/, dir: 'studio' },
  { run: /^- run: npm run build$/, dir: null },
  { run: /^- run: npm run build-studio$/, dir: null },
  { run: /^- run: node scripts\/build-studio\.mjs --check$/, dir: null },
  { run: /^- run: node scripts\/check-studio-launch\.mjs$/, dir: null },
  { run: /^- run: node scripts\/check-studio-crash\.mjs$/, dir: null },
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

// Each step is its six-space "- " line plus the deeper lines under it.
function cutSteps(job) {
  const steps = [];
  for (const line of job.split('\n')) {
    if (/^ {6}- /.test(line)) steps.push({ head: line.trim(), dir: null });
    const dir = /^ {8}working-directory:\s*(\S+)\s*$/.exec(line);
    if (dir && steps.length > 0) steps[steps.length - 1].dir = dir[1];
  }
  return steps;
}

function stepProblems(job) {
  const steps = cutSteps(job);
  const problems = [];
  let from = 0;
  for (const required of REQUIRED_STEPS) {
    const at = steps.findIndex((s, i) => i >= from && required.run.test(s.head) && s.dir === required.dir);
    if (at === -1) {
      problems.push(`launch-windows step missing or out of order: ${required.run} in ${required.dir ?? 'root'}`);
      break;
    }
    from = at + 1;
  }
  return problems;
}

function timingProblems(job, name) {
  const last = cutSteps(job).at(-1);
  if (last && TIMING_STEP.test(last.head)) return [];
  return [`${name} does not end with the timing step`];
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
  const studioJob = cutJob(text, 'studio');
  if (studioJob === null) problems.push('studio job is missing');
  else problems.push(...timingProblems(studioJob, 'studio'));
  const job = cutJob(text, 'launch-windows');
  if (job === null) return [...problems, 'launch-windows job is missing'];
  if (!/^ {4}runs-on: windows-latest\s*$/m.test(job)) problems.push('runs-on is not windows-latest');
  if (!/^ {4}timeout-minutes: 20\s*$/m.test(job)) problems.push('timeout-minutes is not 20');
  if (/continue-on-error/.test(job)) problems.push('launch-windows uses continue-on-error');
  if (/^ {4}if:/m.test(job)) problems.push('launch-windows has a job-level if');
  return [...problems, ...stepProblems(job), ...timingProblems(job, 'launch-windows')];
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
  windowsJob, windowsJob.replace(/ {6}- run: node scripts\/check-studio-launch\.mjs\n/, '')),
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
const npmCiStudio = '      - run: npm ci\n        working-directory: studio\n';
breaks('studio npm ci moved to the root', (t) => t.replace(
  windowsJob, windowsJob.replace(npmCiStudio, '      - run: npm ci\n')), 'step missing');
breaks('working-directory removed from npm ci', (t) => t.replace(
  windowsJob, windowsJob.replace('        working-directory: studio\n', '')), 'step missing');
breaks('working-directory commented out', (t) => t.replace(
  windowsJob, windowsJob.replace('        working-directory: studio', '        # working-directory: studio')),
'step missing');
breaks('working-directory moved to another step', (t) => t.replace(
  windowsJob, windowsJob.replace(npmCiStudio, '      - run: npm ci\n')
    .replace('      - run: npm run build\n', '      - run: npm run build\n        working-directory: studio\n')),
'step missing');
breaks('root npm ci given a directory', (t) => t.replace(
  windowsJob, windowsJob.replace('      - run: npm ci\n      - run: npm ci',
    '      - run: npm ci\n        working-directory: studio\n      - run: npm ci')), 'step missing');
breaks('steps out of order', (t) => t.replace(
  windowsJob, windowsJob.replace('      - run: npm run build\n      - run: npm run build-studio\n',
    '      - run: npm run build-studio\n      - run: npm run build\n')), 'step missing');
breaks('step command changed', (t) => t.replace(
  windowsJob, windowsJob.replace('--check', '--list')), 'step missing');
breaks('step moved to another job', (t) => t.replace(
  windowsJob, windowsJob.replace('      - run: node scripts/build-studio.mjs --check\n', ''))
  .replace('      - run: npm test\n', '      - run: node scripts/build-studio.mjs --check\n      - run: npm test\n'),
'step missing');
breaks('runs-on moved to another job', (t) => t.replace(
  windowsJob, windowsJob.replace('    runs-on: windows-latest\n', ''))
  .replace('  launch-windows:\n', '    runs-on: windows-latest\n  launch-windows:\n'), 'runs-on');
breaks('timeout moved to another job', (t) => t.replace(
  windowsJob, windowsJob.replace('    timeout-minutes: 20\n', ''))
  .replace('  launch-windows:\n', '    timeout-minutes: 20\n  launch-windows:\n'), 'timeout-minutes');
breaks('path moved out of push paths', (t) => t.replace(
  "      - 'src/server/**'\n", '').replace('  pull_request:\n', "      - 'src/server/**'\n  pull_request:\n")
  .replace("    paths:\n      - 'studio/**'", "    paths-ignore:\n      - 'studio/**'"), 'push paths lack');
breaks('job removed', (t) => t.replace(windowsJob, '').replace('  launch-windows:\n', ''), 'job is missing');
breaks('timing step removed from studio', (t) => t.replace(
  '      - run: node scripts/studio-launch-timing.mjs --runs 3\n\n', '\n'), 'studio does not end with');
breaks('timing step removed from launch-windows', (t) => t.replace(
  windowsJob, windowsJob.replace('      - run: node scripts/studio-launch-timing.mjs --runs 3\n', '')),
'launch-windows does not end with');
breaks('timing step not last in launch-windows', (t) => t.replace(
  windowsJob, windowsJob.replace('      - run: node scripts/studio-launch-timing.mjs --runs 3\n', '')
    .replace('      - run: node scripts/check-studio-crash.mjs\n',
      '      - run: node scripts/check-studio-crash.mjs\n      - run: node scripts/studio-launch-timing.mjs --runs 3\n'
      + '      - run: npm test\n')), 'launch-windows does not end with');
breaks('timing path missing from pull_request only', (t) => {
  const at = t.indexOf('  pull_request:');
  return t.slice(0, at) + t.slice(at).replace("      - 'scripts/studio-launch-timing.mjs'\n", '');
}, 'pull_request paths lack scripts/studio-launch-timing.mjs');

// The launch check must wait for the killed process and retry the folder cleanup.
export function launchProblems(rawText) {
  const text = rawText.split('\n').map((line) => line.replace(/\/\/.*$/, '')).join('\n');
  const problems = [];
  if (!/^const CLOSE_TIMEOUT_MS = 5_000;$/m.test(text)) problems.push('CLOSE_TIMEOUT_MS is not 5_000');
  const start = text.indexOf('function killAndWaitForExit');
  const kill = start === -1 ? '' : text.slice(start);
  const exitAt = kill.indexOf("child.once('exit'");
  const killAt = kill.indexOf("child.kill('SIGKILL')");
  if (exitAt === -1 || killAt === -1 || exitAt > killAt) problems.push('the kill does not wait for the exit event');
  const lastRm = text.slice(text.lastIndexOf('fs.rmSync'));
  if (!/maxRetries/.test(lastRm)) problems.push('the final rmSync lacks maxRetries');
  return problems;
}

const launch = read('scripts/check-studio-launch.mjs');
assert.deepEqual(launchProblems(launch), [], 'the real launch check has no problems');

function launchBreaks(label, edit, expected) {
  const edited = edit(launch);
  assert.notEqual(edited, launch, `${label}: the edit changed nothing`);
  const problems = launchProblems(edited);
  assert.ok(problems.some((p) => p.includes(expected)), `${label}: got ${JSON.stringify(problems)}`);
}

launchBreaks('other close timeout', (t) => t.replace('CLOSE_TIMEOUT_MS = 5_000', 'CLOSE_TIMEOUT_MS = 500'),
  'CLOSE_TIMEOUT_MS');
launchBreaks('close timeout commented out', (t) => t.replace(
  'const CLOSE_TIMEOUT_MS = 5_000;', '// const CLOSE_TIMEOUT_MS = 5_000;'), 'CLOSE_TIMEOUT_MS');
launchBreaks('exit wait removed', (t) => t.replace(/child\.once\('exit'/g, "child.on('close'"), 'exit event');
launchBreaks('exit wait after the kill', (t) => {
  const at = t.indexOf('function killAndWaitForExit');
  return t.slice(0, at) + t.slice(at)
    .replace("child.once('exit'", "child.on('close'")
    .replace("child.kill('SIGKILL');", "child.kill('SIGKILL');\n    child.once('exit', () => {});");
}, 'exit event');
launchBreaks('exit wait commented out', (t) => {
  const at = t.indexOf('function killAndWaitForExit');
  return t.slice(0, at) + t.slice(at).replace(/child\.once\('exit'/g, "// child.once('exit'");
}, 'exit event');
launchBreaks('maxRetries removed', (t) => t.replace('maxRetries: 10, ', ''), 'maxRetries');
launchBreaks('maxRetries commented out', (t) => t.replace(
  'force: true, maxRetries: 10', 'force: true,\n  // maxRetries: 10'), 'maxRetries');

console.log('Studio workflow tests passed');
