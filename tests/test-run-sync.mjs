// Sync command helper: a run that exited is a success even when the sandbox reports EPERM after it.
import assert from 'node:assert/strict';
import { execText, runSync } from '../dist/modules/state/index.js';

const eperm = Object.assign(new Error('spawnSync git EPERM'), { code: 'EPERM' });
const timeout = Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' });

function fakeSpawn(result) {
  const calls = [];
  const spawn = (file, args, options) => {
    calls.push({ file, args, options });
    return { pid: 1, output: [], signal: null, ...result };
  };
  return { spawn, calls };
}

// Status 0 with an EPERM error is a success and keeps its full output.
{
  const { spawn } = fakeSpawn({ status: 0, stdout: 'full output\n', stderr: '', error: eperm });
  assert.equal(execText('git', ['status'], {}, spawn), 'full output\n');
  assert.equal(runSync('git', ['status'], {}, spawn).error, undefined);
}

// Status null with an EPERM error is blocked by the sandbox, and the message says so.
{
  const { spawn } = fakeSpawn({ status: null, stdout: '', stderr: '', error: eperm });
  assert.throws(() => execText('git', ['status'], {}, spawn), (err) => {
    assert.match(err.message, /"git status"/);
    assert.match(err.message, /sandbox/);
    assert.match(err.message, /allow/);
    return true;
  });
}

// Status null with a timeout error keeps the original error.
{
  const { spawn } = fakeSpawn({ status: null, stdout: '', stderr: '', error: timeout });
  assert.throws(() => execText('git', ['log'], {}, spawn), (err) => err === timeout);
}

// Status null with no error (killed by a signal) stays a failure.
{
  const { spawn } = fakeSpawn({ status: null, stdout: '', stderr: '', signal: 'SIGKILL' });
  assert.throws(() => execText('git', ['log'], {}, spawn), /without an exit status/);
}

// A non-zero status throws with the status and stderr.
{
  const { spawn } = fakeSpawn({ status: 128, stdout: '', stderr: 'fatal: not a repo\n' });
  assert.throws(() => execText('git', ['status'], {}, spawn), (err) => {
    assert.equal(err.status, 128);
    assert.equal(err.stderr, 'fatal: not a repo\n');
    assert.match(err.message, /fatal: not a repo/);
    return true;
  });
}

// Options reach the spawn function with utf8 encoding, and cwd is kept.
{
  const { spawn, calls } = fakeSpawn({ status: 0, stdout: 'ok', stderr: '' });
  assert.equal(execText('git', ['rev-parse'], { cwd: '/repo' }, spawn), 'ok');
  assert.equal(calls[0].file, 'git');
  assert.deepEqual(calls[0].args, ['rev-parse']);
  assert.equal(calls[0].options.encoding, 'utf8');
  assert.equal(calls[0].options.cwd, '/repo');
}

// Real child processes: an ignored or inherited stream has no output, so it is treated as empty.
{
  assert.equal(execText(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' }), '');
  assert.equal(execText(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'inherit' }), '');
  assert.equal(
    execText(process.execPath, ['-e', 'console.log("out")'], { stdio: ['ignore', 'pipe', 'ignore'] }),
    'out\n',
  );
}

// Real child processes: a failed run throws CommandError with its status, and an ignored stderr is empty.
{
  assert.throws(
    () => execText(process.execPath, ['-e', 'process.exit(3)'], { stdio: 'ignore' }),
    (err) => err.name === 'CommandError' && err.status === 3 && err.stderr === '',
  );
  assert.throws(
    () => execText(
      process.execPath,
      ['-e', 'console.error("boom"); process.exit(2)'],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    ),
    (err) => err.name === 'CommandError' && err.status === 2 && err.stderr === '',
  );
}

// runSync with encoding utf8 returns string output from a real child process.
{
  const result = runSync(process.execPath, ['-e', 'console.log("text")'], { encoding: 'utf8' });
  assert.equal(typeof result.stdout, 'string');
  assert.equal(result.stdout, 'text\n');
}

console.log('test-run-sync: all assertions passed');
