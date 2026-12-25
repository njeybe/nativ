// End to end: a killed caller leaves the job running; two completes share one run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { completeTask } from '../dist/app/task-complete.js';
import { listJobs } from '../dist/modules/gate/index.js';
import { resolveState, statePath } from '../dist/modules/state/index.js';

const self = fileURLToPath(import.meta.url);
const gateIndex = pathToFileURL(path.resolve(path.dirname(self), '../dist/modules/gate/index.js')).href;
const [, , mode, dir, home] = process.argv;
const isFullSuite = (c) => (c ?? '').includes('FAKESUITE');

// The counter is an absolute path outside the project, so a run never changes a target file.
const slowCommand = (counter) => {
  const script = `require('fs').appendFileSync(${JSON.stringify(counter)},'x');`
    + 'setTimeout(()=>{},2500)';
  return `node -e ${JSON.stringify(script)} FAKESUITE`;
};

// Starts the job worker in its own process, outside the caller's lifetime.
function startOutside(job, jobsDir, homeDir) {
  const code = `import('${gateIndex}').then((m) => m.runJob(${JSON.stringify(job.id)},`
    + `{ jobsDir: ${JSON.stringify(jobsDir)}, home: ${JSON.stringify(homeDir)}, pollMs: 20 }))`;
  const child = spawn(process.execPath, ['-e', code], {
    detached: true, stdio: 'ignore', windowsHide: true,
  });
  child.unref();
}

if (mode === 'child') {
  const start = (job, jobsDir) => startOutside(job, jobsDir, home);
  process.env.NATIV_AGENT_ID = 'child';
  const jobDeps = { isFullSuite, pollMs: 50, start };
  await completeTask({ taskId: 'one', root: dir, jobDeps, isolation: 'none' });
  process.exit(0);
}

console.log('--- Job end to end ---');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-job-e2e-'));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-job-e2e-out-'));
const homeDir = path.join(outside, 'home');
const counterFile = path.join(outside, 'runs.txt');
const threeCounter = path.join(outside, 'three.txt');
const git = (...a) => execFileSync('git', a, { cwd: root, stdio: 'ignore' });
git('init', '-q');
git('config', 'user.email', 't@t.t');
git('config', 'user.name', 't');
fs.writeFileSync(path.join(root, 'a.txt'), 'one');
fs.mkdirSync(path.join(root, '.ai'), { recursive: true });
const task = (id, counter) => ({
  id, title: id, description: '', assignedSubagent: 'backend', dependencies: [],
  targetFiles: ['a.txt'], status: 'in_progress', verificationCommand: `${slowCommand(counter)} ${id}`,
});
fs.writeFileSync(path.join(root, '.ai', 'master_plan.json'), JSON.stringify({
  version: '1.0.0', projectName: 'e2e', lastUpdated: new Date().toISOString(),
  overallStatus: 'in_progress', activeMilestoneId: 'm1',
  milestones: [{
    id: 'm1', name: 'One', status: 'in_progress',
    tasks: [task('one', counterFile), task('two', counterFile), task('three', threeCounter)],
  }],
}));
git('add', '-A');
git('commit', '-qm', 'base');
fs.writeFileSync(path.join(root, 'a.txt'), 'edited');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = check();
    if (v) return v;
    await sleep(100);
  }
  return null;
}
const countAt = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').length : 0);
const runs = () => countAt(counterFile);
const allJobs = () => listJobs(statePath(resolveState(root), 'jobsDir'));
const finished = () => allJobs().find((j) => j.status === 'passed' || j.status === 'failed');

// Kill the caller once the check runs; the job must finish and record its result.
const caller = spawn(process.execPath, [self, 'child', root, homeDir], { stdio: 'ignore' });
assert.ok(await until(() => runs() > 0, 20000), 'the suite command started');
caller.kill('SIGKILL');
await new Promise((r) => caller.once('exit', r));
const done = await until(finished, 30000);
assert.ok(done, 'the job recorded a result after the caller died');
assert.equal(done.status, 'passed');
assert.equal(runs(), 1);

// Two concurrent completes of one task share one suite run.
let starts = 0;
const deps = {
  isFullSuite,
  pollMs: 50,
  start: (job, jobsDir) => {
    starts += 1;
    startOutside(job, jobsDir, homeDir);
  },
};
process.env.NATIV_AGENT_ID = 'parent';
const complete = () => completeTask({ taskId: 'two', root, jobDeps: deps, isolation: 'none' });
const both = await Promise.all([complete(), complete()]);
assert.ok(both.some((r) => r.ok), JSON.stringify(both));
assert.equal(starts, 1);
assert.equal(runs(), 2);

// The second call fingerprints only after the first run has started, the order that used to
// split the job key. Blocks in small Atomics.wait steps, at most 20 seconds, and returns as
// soon as the run starts.
const pause = new Int32Array(new SharedArrayBuffer(4));
function holdUntilStarted(file, ms) {
  const end = Date.now() + ms;
  while (countAt(file) === 0 && Date.now() < end) Atomics.wait(pause, 0, 0, 20);
  return countAt(file) > 0;
}
let threeCalls = 0;
let heldUntilStarted = false;
let threeStarts = 0;
const threeDeps = {
  isFullSuite: (c) => {
    const full = isFullSuite(c);
    if (full && c.endsWith(' three')) {
      threeCalls += 1;
      if (threeCalls === 2) heldUntilStarted = holdUntilStarted(threeCounter, 20000);
    }
    return full;
  },
  pollMs: 50,
  start: (job, jobsDir) => {
    threeStarts += 1;
    startOutside(job, jobsDir, homeDir);
  },
};
const threeComplete = () => completeTask({ taskId: 'three', root, jobDeps: threeDeps, isolation: 'none' });
const threeBoth = await Promise.all([threeComplete(), threeComplete()]);
assert.ok(heldUntilStarted, 'the first run started before the second call fingerprinted');
assert.ok(threeBoth.some((r) => r.ok), JSON.stringify(threeBoth));
assert.equal(threeStarts, 1);
const threeDone = await until(
  () => allJobs().find((j) => j.taskId === 'three' && j.status === 'passed'), 30000,
);
assert.ok(threeDone, 'the shared job for task three passed');
assert.equal(countAt(threeCounter), 1);

console.log('Job end to end OK');
