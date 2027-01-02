// Only the owner switches the profile; anyone can show it, with each overridden value marked.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runProfileCommand } from '../dist/commands/profile.js';
import { PROFILE_DEFAULTS } from '../dist/core/profiles.js';

const GATE_ENV = ['NATIV_ROLE', 'NATIV_HEADLESS_OVERRIDE', 'NATIV_CI_OVERRIDE'];
const savedEnv = Object.fromEntries(GATE_ENV.map((name) => [name, process.env[name]]));
const owner = { interactive: true };
const createdRoots = [];

function configFile(root) {
  return path.join(root, '.nativ', 'config.json');
}

function readConfig(root) {
  return fs.readFileSync(configFile(root), 'utf8');
}

function createProject(config) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'profile-command-'));
  createdRoots.push(root);
  fs.mkdirSync(path.join(root, '.ai'));
  fs.mkdirSync(path.join(root, '.nativ'));
  fs.writeFileSync(configFile(root), JSON.stringify(config));
  return root;
}

// Removes colour codes so the assertions read the words only.
function plain(text) {
  return text.replace(/\u001b\[[0-9;]*m/g, '');
}

// Runs the command and returns what it printed and the exit code it set.
async function runCaptured(run) {
  const out = [];
  const err = [];
  const log = console.log;
  const error = console.error;
  console.log = (...args) => out.push(args.join(' '));
  console.error = (...args) => err.push(args.join(' '));
  process.exitCode = 0;
  try {
    await run();
    return { out: plain(out.join('\n')), err: plain(err.join('\n')), exitCode: process.exitCode };
  } finally {
    console.log = log;
    console.error = error;
    process.exitCode = 0;
  }
}

// Stands in for a run with no terminal, such as an agent's headless run.
async function withoutTerminal(run) {
  const saved = process.stdin.isTTY;
  process.stdin.isTTY = false;
  try {
    return await run();
  } finally {
    process.stdin.isTTY = saved;
  }
}

try {
  for (const name of GATE_ENV) delete process.env[name];

  // An agent cannot switch, not even to a looser profile, and the config stays as it was.
  {
    const root = createProject({ profile: 'enterprise' });
    const before = readConfig(root);
    process.env.NATIV_ROLE = 'worker';
    for (const target of ['prototype', 'solo', 'enterprise']) {
      const result = await runCaptured(() => runProfileCommand(target, root, owner));
      assert.equal(result.exitCode, 1, `an agent cannot switch to ${target}`);
      assert.match(result.err, new RegExp(`nativ profile ${target} is for the owner`));
    }
    delete process.env.NATIV_ROLE;
    assert.equal(readConfig(root), before);
  }

  // A run without a terminal cannot switch either.
  {
    const root = createProject({ profile: 'enterprise' });
    const before = readConfig(root);
    const result = await withoutTerminal(() => runCaptured(() => runProfileCommand('solo', root)));
    assert.equal(result.exitCode, 1);
    assert.match(result.err, /needs an interactive terminal/);
    assert.equal(readConfig(root), before);
  }

  // The owner, in a terminal, switches the profile.
  {
    const root = createProject({ profile: 'enterprise' });
    const result = await runCaptured(() => runProfileCommand('solo', root, owner));
    assert.equal(result.exitCode, 0);
    assert.match(result.out, /Switched active profile to SOLO/);
    const saved = JSON.parse(readConfig(root));
    assert.equal(saved.profile, 'solo');
    assert.equal(saved.testIntegrity, PROFILE_DEFAULTS.solo.testIntegrity);
  }

  // A typo gets its own message, for an agent too, and the config stays as it was.
  {
    const root = createProject({ profile: 'enterprise' });
    const before = readConfig(root);
    process.env.NATIV_ROLE = 'worker';
    const agent = await runCaptured(() => runProfileCommand('sola', root, owner));
    delete process.env.NATIV_ROLE;
    const typedByOwner = await runCaptured(() => runProfileCommand('sola', root, owner));
    for (const result of [agent, typedByOwner]) {
      assert.equal(result.exitCode, 1);
      assert.match(result.err, /Invalid profile "sola"/);
      assert.doesNotMatch(result.err, /is for the owner/);
    }
    assert.equal(readConfig(root), before);
  }

  // Showing is free for an agent with no terminal, and marks each value an override changed.
  {
    const root = createProject({ profile: 'enterprise', testIntegrity: 'off', skippedCheck: 'warn' });
    process.env.NATIV_ROLE = 'worker';
    const result = await withoutTerminal(() => runCaptured(() => runProfileCommand(undefined, root)));
    delete process.env.NATIV_ROLE;
    assert.equal(result.exitCode, 0);
    assert.match(result.out, /Test Integrity:\s+off \(the profile has block\)/);
    assert.match(result.out, /Skipped check:\s+warn \(the profile has block\)/);
    assert.match(result.out, /Enforcement:\s+block$/m);
    assert.match(result.out, /Headless CI\/CD:\s+restricted/);
    const marks = result.out.match(/\(the profile has /g) ?? [];
    assert.equal(marks.length, 2, 'only the two overrides are marked');
  }

  // A profile with no overrides has no marks.
  {
    const root = createProject({ profile: 'solo' });
    const result = await runCaptured(() => runProfileCommand(undefined, root));
    assert.equal(result.exitCode, 0);
    assert.match(result.out, /Test Integrity:\s+block$/m);
    assert.doesNotMatch(result.out, /the profile has/);
  }

  // --json keeps today's keys, prints the values in use and lists the overrides.
  {
    const root = createProject({ profile: 'enterprise', testIntegrity: 'off' });
    process.env.NATIV_ROLE = 'worker';
    const json = { json: true };
    const result = await withoutTerminal(() => runCaptured(() => runProfileCommand(undefined, root, json)));
    delete process.env.NATIV_ROLE;
    const data = JSON.parse(result.out);
    for (const key of Object.keys(PROFILE_DEFAULTS.enterprise)) {
      assert.ok(key in data, `--json keeps ${key}`);
    }
    assert.equal(data.testIntegrity, 'off');
    assert.equal(data.enforcement, 'block');
    assert.deepEqual(data.overrides, ['testIntegrity']);
  }
  {
    const root = createProject({ profile: 'solo' });
    const result = await runCaptured(() => runProfileCommand(undefined, root, { json: true }));
    assert.deepEqual(JSON.parse(result.out).overrides, []);
  }
} finally {
  for (const name of GATE_ENV) {
    if (savedEnv[name] === undefined) delete process.env[name];
    else process.env[name] = savedEnv[name];
  }
  for (const root of createdRoots) fs.rmSync(root, { recursive: true, force: true });
}

console.log('profile command ok');
