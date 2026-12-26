// Job store: ids, keys, fingerprints, dead-job detection, concurrent updates and pruning.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  createJob, readJob, listJobs, updateJob, jobLogPath, jobKey, effectiveStatus, treeFingerprint, runJob,
} from '../dist/modules/gate/index.js';
import { homeBlockedMessage } from '../dist/modules/state/index.js';
import { blockedFolderNote } from '../dist/app/task-gate.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'job-store-'));
const dir = path.join(tmp, 'jobs');
const base = { command: 'npm test', commit: 'abc', root: tmp, fingerprint: 'clean', timeoutMs: 1000 };

const a = createJob(dir, base);
const b = createJob(dir, base);
assert.notEqual(a.id, b.id);
assert.match(a.id, /^[a-z0-9]{6,20}$/);
assert.equal(path.basename(jobLogPath(dir, a.id)), `${a.id}.log`);
assert.equal(readJob(dir, a.id).status, 'queued');
assert.equal(readJob(dir, 'nope'), null);

// Dead pid and stale heartbeat read as lost.
const now = 1_000_000;
const run = { ...a, status: 'running', pid: 42, heartbeatAt: now - 1000 };
assert.equal(effectiveStatus(run, now, () => true), 'running');
assert.equal(effectiveStatus(run, now, () => false), 'lost');
assert.equal(effectiveStatus({ ...run, heartbeatAt: now - 61_000 }, now, () => true), 'lost');
assert.equal(effectiveStatus({ ...run, status: 'passed' }, now, () => false), 'passed');

// Two writers on the same job leave a valid file with both keys.
await Promise.all([
  ...Array.from({ length: 5 }, () => Promise.resolve().then(() => updateJob(dir, a.id, { pid: 7 }))),
  ...Array.from({ length: 5 }, () => Promise.resolve().then(() => updateJob(dir, a.id, { exitCode: 0 }))),
]);
const after = readJob(dir, a.id);
assert.equal(after.pid, 7);
assert.equal(after.exitCode, 0);

// Pruning keeps the newest 50 finished jobs and never a running one.
const running = createJob(dir, base);
updateJob(dir, running.id, { status: 'running', pid: 1, heartbeatAt: Date.now() });
for (let i = 0; i < 60; i++) {
  const j = createJob(dir, base, 2_000 + i);
  updateJob(dir, j.id, { status: 'passed' });
}
createJob(dir, base);
const jobs = listJobs(dir);
assert.equal(jobs.filter((j) => j.status === 'passed').length, 50);
assert.ok(jobs.some((j) => j.id === running.id));

// A task's newest verified record survives pruning; its older one does not.
const vdir = path.join(tmp, 'verified-jobs');
const vbase = { ...base, taskId: 'task-9', command: 'verified: npm test' };
const finish = (input, at) => {
  const j = createJob(vdir, input, at);
  updateJob(vdir, j.id, { status: 'passed' });
  return j;
};
const oldVerified = finish(vbase, 1_000);
const newVerified = finish(vbase, 1_001);
for (let i = 0; i < 60; i++) finish(base, 3_000 + i);
createJob(vdir, base, 9_000);
assert.ok(readJob(vdir, newVerified.id), 'newest verified record is kept');
assert.equal(readJob(vdir, oldVerified.id), null);
assert.equal(listJobs(vdir).filter((j) => j.command === 'npm test' && j.status === 'passed').length, 50);

// Fingerprint: same change same key, different change different key.
const repo = path.join(tmp, 'repo');
fs.mkdirSync(repo);
const g = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
g('init', '-q');
g('config', 'user.email', 't@t');
g('config', 'user.name', 't');
fs.writeFileSync(path.join(repo, 'f.txt'), 'one\n');
g('add', '.');
g('commit', '-qm', 'init');
assert.equal(treeFingerprint(repo), 'clean');
fs.writeFileSync(path.join(repo, 'f.txt'), 'two\n');
const f1 = treeFingerprint(repo);
assert.equal(f1, treeFingerprint(repo));
fs.writeFileSync(path.join(repo, 'f.txt'), 'three\n');
const f2 = treeFingerprint(repo);
assert.notEqual(f1, f2);
assert.notEqual(jobKey(repo, 'c1', f1, 'x'), jobKey(repo, 'c1', f2, 'x'));
assert.equal(jobKey(repo, 'c1', f1, 'x'), jobKey(repo, 'c1', f1, 'x'));
fs.writeFileSync(path.join(repo, 'new.txt'), 'x');
assert.notEqual(treeFingerprint(repo), f2);
assert.equal(treeFingerprint(repo, ['f.txt']), f2);

// An untracked folder link is hashed by its link text and never read as a file.
fs.mkdirSync(path.join(repo, 'real-dir'));
fs.writeFileSync(path.join(repo, 'real-dir', 'inner.txt'), 'x');
fs.mkdirSync(path.join(repo, 'other-dir'));
fs.writeFileSync(path.join(repo, 'other-dir', 'inner.txt'), 'x');
const linkPath = path.join(repo, 'linked-dir');
fs.symlinkSync(path.join(repo, 'real-dir'), linkPath,
  process.platform === 'win32' ? 'junction' : 'dir');
const withLink = treeFingerprint(repo);
assert.equal(withLink, treeFingerprint(repo));
assert.notEqual(withLink, 'clean');

// Git may treat a Windows junction as a folder, so only Linux and macOS prove the hash.
if (process.platform !== 'win32') {
  fs.rmSync(linkPath);
  assert.notEqual(treeFingerprint(repo), withLink, 'removing the link changes the fingerprint');
  fs.symlinkSync(path.join(repo, 'other-dir'), linkPath, 'dir');
  assert.notEqual(treeFingerprint(repo), withLink, 're-pointing the link changes the fingerprint');
}

// A lock the home refuses: the job is lost, its log holds the blocked-folder message, and the command never runs.
const lockHome = path.join(tmp, 'lock-home');
fs.mkdirSync(lockHome);
const refused = Object.assign(new Error('EACCES: permission denied'), {
  code: 'EACCES', path: path.join(lockHome, 'check.lock'),
});
const blockedJob = createJob(dir, { ...base, command: 'node -e "require(\'node:fs\').writeFileSync(\'ran.txt\',\'x\')"' });
const lost = await runJob(blockedJob.id, {
  jobsDir: dir, home: lockHome, acquire: async () => { throw refused; },
});
assert.equal(lost.status, 'lost');
assert.equal(readJob(dir, blockedJob.id).status, 'lost');
assert.equal(
  fs.readFileSync(jobLogPath(dir, blockedJob.id), 'utf8'),
  `${homeBlockedMessage(refused, lockHome)}\n`,
);
assert.equal(fs.existsSync(path.join(tmp, 'ran.txt')), false, 'the command did not run');

// A lost job's log shows only the three-line message, not other output with a stack trace.
const message = homeBlockedMessage(refused, lockHome);
const crashLog = `Error: worker crashed\n    at run (worker.js:1:1)\n    at main (worker.js:2:1)\n`
  + `${message}\n    at trailing (worker.js:9:9)\n`;
assert.equal(blockedFolderNote(crashLog), message);
assert.equal(blockedFolderNote('Error: worker crashed\n    at run (worker.js:1:1)\n'), null);

fs.rmSync(tmp, { recursive: true, force: true });
console.log('job store: ok');
