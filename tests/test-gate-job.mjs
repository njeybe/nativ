// Full-suite checks run as background jobs: single flight, reuse, pending, failure, lost, inline.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { completeTask } from '../dist/app/task-complete.js';
import { renderComplete } from '../dist/app/task-text.js';
import { listJobs, runJob, updateJob } from '../dist/modules/gate/index.js';
import { resolveState, statePath } from '../dist/modules/state/index.js';

console.log('--- Gate full-suite job ---');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-gate-job-'));
const home = path.join(dir, 'home');
const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
git('init', '-q');
git('config', 'user.email', 't@t.t');
git('config', 'user.name', 't');
fs.writeFileSync(path.join(dir, 'a.txt'), 'one');
fs.mkdirSync(path.join(dir, '.ai'), { recursive: true });
const planFile = path.join(dir, '.ai', 'master_plan.json');
const cmd = (body) => `node -e "${body}" FAKESUITE`;
const task = (id, command) => ({
  id, title: id, description: '', assignedSubagent: 'backend', dependencies: [],
  targetFiles: ['a.txt'], status: 'in_progress', verificationCommand: command,
});
const writePlan = (tasks) => fs.writeFileSync(planFile, JSON.stringify({
  version: '1.0.0', projectName: 'gj', lastUpdated: new Date().toISOString(),
  overallStatus: 'in_progress', activeMilestoneId: 'm1',
  milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks }],
}));
const statusOf = (id) => JSON.parse(fs.readFileSync(planFile, 'utf8'))
  .milestones[0].tasks.find((t) => t.id === id).status;
const reopen = (id) => {
  const p = JSON.parse(fs.readFileSync(planFile, 'utf8'));
  const t = p.milestones[0].tasks.find((x) => x.id === id);
  t.status = 'in_progress';
  delete t.completedAt;
  // Write then rename, so a reader never sees half a plan.
  fs.writeFileSync(`${planFile}.tmp`, JSON.stringify(p));
  fs.renameSync(`${planFile}.tmp`, planFile);
};
const runsFile = path.join(dir, 'runs.txt');
const runs = () => (fs.existsSync(runsFile) ? fs.readFileSync(runsFile, 'utf8').length : 0);
const bump = `require('fs').appendFileSync('runs.txt','x')`;
const slow = (ms) => cmd(`${bump};setTimeout(()=>{},${ms})`);

writePlan([
  task('conc', slow(600)), task('wait', slow(1500)), task('zero', slow(1400)), task('bad', cmd(`console.log('MARKER-BAD');process.exit(2)`)),
  task('lost', slow(10)), task('inline', `node -e "${bump}"`),
]);
git('add', '-A');
git('commit', '-qm', 'base');

fs.writeFileSync(path.join(dir, 'a.txt'), 'edited');
let starts = 0;
const deps = {
  isFullSuite: (c) => (c ?? '').includes('FAKESUITE'),
  pollMs: 50,
  start: (job, jobsDir) => {
    starts += 1;
    void runJob(job.id, { jobsDir, home, pollMs: 20 });
  },
};
const complete = (taskId, extra = {}) => completeTask({ taskId, root: dir, jobDeps: deps, isolation: 'none', ...extra });
process.env.NATIV_AGENT_ID = 'a1';

// Two concurrent completes start one job.
const both = await Promise.all([complete('conc'), complete('conc')]);
assert.equal(starts, 1);
assert.ok(both.some((r) => r.ok), 'one complete passes');
assert.equal(runs(), 1);

// Same commit and same change after a passed job: reused, not rerun.
reopen('conc');
const again = await complete('conc');
assert.equal(again.ok, true, JSON.stringify(again));
assert.equal(starts, 1);
assert.equal(runs(), 1);

// Same commit, different uncommitted change: reruns.
fs.writeFileSync(path.join(dir, 'a.txt'), 'two');
reopen('conc');
const rerun = await complete('conc');
assert.equal(rerun.ok, true, JSON.stringify(rerun));
assert.equal(starts, 2, 'a changed file starts a new job');
assert.equal(runs(), 2);

// waitMs reached: pending, task stays in progress; the next complete joins the same job.
const pending = await complete('wait', { waitMs: 100 });
assert.equal(pending.code, 'pending');
assert.equal(pending.pending, true);
assert.ok(pending.jobId);
const text = renderComplete(pending, 'wait').lines.map((l) => l.text ?? String(l)).join('\n');
assert.ok(text.includes(`nativ job wait ${pending.jobId}`), text);
assert.ok(text.includes('not a failure'), text);
assert.equal(statusOf('wait'), 'in_progress');
const joined = await complete('wait');
assert.equal(joined.ok, true, JSON.stringify(joined));
assert.equal(starts, 3);

// waitMs 0 (--no-wait): pending at once with a job id; the next complete joins it.
const startsBeforeZero = starts;
const zero = await complete('zero', { waitMs: 0 });
assert.equal(zero.code, 'pending');
assert.equal(zero.pending, true);
assert.ok(zero.jobId);
assert.equal(statusOf('zero'), 'in_progress');
assert.equal(starts, startsBeforeZero + 1);
const zeroJoined = await complete('zero');
assert.equal(zeroJoined.ok, true, JSON.stringify(zeroJoined));
assert.equal(starts, startsBeforeZero + 1);

// Failed job: one failure with the log digest, task not blocked after one attempt.
const bad = await complete('bad');
assert.equal(bad.code, 'verify_failed');
assert.ok(bad.failure.stdout.includes('MARKER-BAD'));
assert.equal(statusOf('bad'), 'in_progress');

// Lost job: infrastructure stop with a retry hint.
const lostDeps = {
  ...deps,
  isAlive: () => false,
  start: (job, jobsDir) => { updateJob(jobsDir, job.id, { pid: 999999 }); },
};
const lost = await completeTask({ taskId: 'lost', root: dir, jobDeps: lostDeps });
assert.equal(lost.code, 'job_lost');
assert.ok(lost.reason.includes('nativ task complete lost'));
assert.equal(statusOf('lost'), 'in_progress');

// Short checks run inline: no job is started.
const before = starts;
const inline = await complete('inline');
assert.equal(inline.ok, true, JSON.stringify(inline));
assert.equal(starts, before);

// No git: a full-suite check still runs as a job, and its key is never reused.
const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-gate-job-nogit-'));
fs.mkdirSync(path.join(bare, '.ai'), { recursive: true });
fs.writeFileSync(path.join(bare, 'a.txt'), 'one');
const barePlan = path.join(bare, '.ai', 'master_plan.json');
const bareTask = (id) => task(id, cmd(`${bump}`));
fs.writeFileSync(barePlan, JSON.stringify({
  version: '1.0.0', projectName: 'gj', lastUpdated: new Date().toISOString(),
  overallStatus: 'in_progress', activeMilestoneId: 'm1',
  milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [bareTask('ng')] }],
}));
const startsBeforeBare = starts;
const noGit = await completeTask({ taskId: 'ng', root: bare, jobDeps: deps, isolation: 'none' });
assert.equal(noGit.ok, true, JSON.stringify(noGit));
assert.equal(starts, startsBeforeBare + 1, 'the check ran as a job');

// Without git the key is never reused: a second completion starts a new job.
const bareRaw = JSON.parse(fs.readFileSync(barePlan, 'utf8'));
bareRaw.milestones[0].tasks[0].status = 'in_progress';
delete bareRaw.milestones[0].tasks[0].completedAt;
fs.writeFileSync(barePlan, JSON.stringify(bareRaw));
const noGitAgain = await completeTask({ taskId: 'ng', root: bare, jobDeps: deps, isolation: 'none' });
assert.equal(noGitAgain.ok, true, JSON.stringify(noGitAgain));
assert.equal(starts, startsBeforeBare + 2, 'a second no-git completion starts a new job');

// No verified record is written without git.
const bareJobs = listJobs(statePath(resolveState(bare), 'jobsDir'));
const verifiedJobs = bareJobs.filter((j) => j.taskId === 'ng' && j.command.startsWith('verified:'));
assert.equal(verifiedJobs.length, 0, 'no verified record without git');
fs.rmSync(bare, { recursive: true, force: true });

console.log('Gate full-suite job OK');
