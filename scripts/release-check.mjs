#!/usr/bin/env node
// Pre-release pass, in the order of .github/workflows/release.yml, ending in a smoke run of the
// installed tarball. Usage: node scripts/release-check.mjs [--quick]   (--quick skips the full suite)

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const quick = process.argv.includes('--quick');
const BUNDLE_OUTPUTS = ['bin', 'templates', 'data', 'packs', 'package.json'];
const TAIL_LINES = 15;
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const tempDirs = [];

class StepFailure extends Error {}

function makeTemp(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `nativ-release-${label}-`));
  tempDirs.push(dir);
  return dir;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? repoRoot,
    env: options.env ?? process.env,
    encoding: 'utf8',
    shell: options.shell ?? false,
    maxBuffer: 256 * 1024 * 1024,
  });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  if (result.error) throw new StepFailure(`${result.error.message}\n${output}`);
  if (result.status !== 0) throw new StepFailure(`exit ${result.status}\n${output}`);
  return result.stdout ?? '';
}

function removeBundleOutputs() {
  for (const name of BUNDLE_OUTPUTS) {
    fs.rmSync(path.join(repoRoot, 'plugin', name), { recursive: true, force: true });
  }
}

function cleanup() {
  removeBundleOutputs();
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
}

function smokeSteps(state) {
  // On Windows npm puts nativ.cmd in the prefix folder itself, and a .cmd file needs a shell.
  const isWindows = process.platform === 'win32';
  const binDir = isWindows ? state.prefix : path.join(state.prefix, 'bin');
  const binPath = path.join(binDir, isWindows ? 'nativ.cmd' : 'nativ');
  const shellArg = (arg) => (isWindows ? `"${arg}"` : arg);
  const home = makeTemp('home');
  const repo = makeTemp('repo');
  const env = { PATH: `${binDir}${path.delimiter}${process.env.PATH}`, HOME: home };
  const nativ = (...args) => run(
    isWindows ? `"${binPath}"` : binPath,
    args.map(shellArg),
    { cwd: repo, env, shell: isWindows },
  );
  const git = (...args) => run('git', args, { cwd: repo, env });

  return [
    ['smoke: git repo with one commit', () => {
      git('init', '-q');
      git('config', 'user.name', 'release check');
      git('config', 'user.email', 'release-check@nativ.invalid');
      fs.writeFileSync(path.join(repo, 'README.md'), '# smoke\n');
      git('add', '-A');
      git('commit', '-q', '-m', 'init');
    }],
    ['smoke: installed package contains the Studio', () => {
      const root = path.join(state.prefix, isWindows ? '' : 'lib', 'node_modules', '@njeybe', 'nativ');
      for (const file of ['host.mjs', path.join('web', 'index.html')]) {
        const full = path.join(root, 'dist', 'studio', file);
        if (!fs.existsSync(full)) throw new StepFailure(`installed package is missing dist/studio/${file}`);
      }
    }],
    ['smoke: --version matches package.json', () => {
      const got = nativ('--version').trim();
      if (got !== state.version) throw new StepFailure(`installed ${got}, package.json ${state.version}`);
    }],
    ['smoke: init --lite', () => nativ('init', '--lite')],
    ['smoke: task add', () => nativ('task', 'add', 'Smoke task', '-f', 'src/a.ts', '-v', 'node -e 0')],
    ['smoke: task next --json parses', () => {
      JSON.parse(nativ('task', 'next', '--json'));
    }],
    ['smoke: task start', () => nativ('task', 'start', 'task-01')],
    ['smoke: write src/a.ts', () => {
      fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'export const a = 1;\n');
    }],
    ['smoke: task complete', () => nativ('task', 'complete', 'task-01')],
    ['smoke: task show is completed', () => {
      const shown = JSON.parse(nativ('task', 'show', 'task-01', '--json'));
      const status = shown.status ?? shown.task?.status;
      if (status !== 'completed') throw new StepFailure(`status is ${status}`);
    }],
  ];
}

function buildSteps() {
  const state = {
    version: JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version,
    packDir: makeTemp('pack'),
    prefix: makeTemp('prefix'),
  };
  const steps = [
    ['remove bundle outputs', removeBundleOutputs],
    ['npm run build', () => run(npm, ['run', 'build'])],
    ['npm run build-studio', () => run(npm, ['run', 'build-studio'])],
    ['build-studio --check', () => run('node', ['scripts/build-studio.mjs', '--check'])],
  ];
  if (!quick) steps.push(['node tests/run-all.mjs', () => run('node', ['tests/run-all.mjs'])]);
  steps.push(
    ['sync-plugin --check', () => run('node', ['scripts/sync-plugin.mjs', '--check'])],
    ['npm run bundle-plugin', () => run(npm, ['run', 'bundle-plugin'])],
    ['check-plugin-paths --bundled', () => run('node', ['scripts/check-plugin-paths.mjs', '--bundled'])],
    ['npm pack', () => {
      const out = run(npm, ['pack', '--pack-destination', state.packDir, '--json']);
      state.tarball = path.join(state.packDir, JSON.parse(out)[0].filename);
    }],
    ['npm install -g', () => run(npm, ['install', '-g', '--prefix', state.prefix, state.tarball])],
    ...smokeSteps(state),
  );
  return steps;
}

function main() {
  let failed = false;
  try {
    for (const [name, step] of buildSteps()) {
      try {
        step();
        console.log(`ok      ${name}`);
      } catch (error) {
        const tail = String(error.message).trimEnd().split('\n').slice(-TAIL_LINES).join('\n');
        console.log(`FAILED  ${name}\n${tail}`);
        failed = true;
        break;
      }
    }
  } finally {
    cleanup();
  }
  process.exit(failed ? 1 : 0);
}

main();
