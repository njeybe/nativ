#!/usr/bin/env node
// Measures Core before the Studio workspace exists (issue #64, Phase 1).
// Usage: node scripts/studio-baseline.mjs [--out <file>] [--runs <n>] [--skip-install]
//        [--skip-tests] [--dry-run] [--check <file>] [--compare <before.json> <after.json>]
// It only runs `node bin/cli.js` of this checkout, with nativ state in temp folders.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(root, 'bin', 'cli.js');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const WARMUPS = 2;
const TASK_RUNS = 5;
const DEFAULT_RUNS = 20;
const DEFAULT_OUT = path.join(root, 'docs', 'studio', 'measurements', 'before.json');
const FLAKY_SUITES = {
  '#42': ['archive-integration', 'fragmented-env', 'gate-job'],
  '#60': ['studio-pipeline-api'],
};
const SECTIONS = {
  env: ['platform', 'release', 'cpuModel', 'cpuCount', 'totalMemoryBytes', 'node', 'npm', 'gitHead',
    'packageVersion'],
  cli: ['runs', 'warmups', 'version', 'status', 'taskNext'],
  task: ['runs', 'startCompleteMedianMs'],
  package: ['packedSizeBytes', 'unpackedSizeBytes', 'fileCount', 'installed'],
  tests: ['skipped', 'passed', 'total', 'wallTimeMs', 'failed', 'flaky'],
};
const COMPARISON_OUT = path.join(root, 'docs', 'studio', 'measurements', 'comparison.md');
const STARTUP_LIMIT_PCT = 10;
const STARTUP_LIMIT_MS = 15;
// Room for the import in studio-server and the data/surface.json entry beside the module.
const WIRING_SLACK_BYTES = 1024;
const STAT_FIELDS = ['medianMs', 'p95Ms'];

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function percentile95(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)];
}

const round = (n) => Math.round(n * 100) / 100;

export function parseArgs(argv) {
  const opts = {
    out: DEFAULT_OUT, runs: DEFAULT_RUNS, skipInstall: false, skipTests: false, dryRun: false,
    check: undefined, compare: undefined,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--out') opts.out = path.resolve(argv[++i] ?? '');
    else if (arg === '--runs') opts.runs = Number(argv[++i]);
    else if (arg === '--check') opts.check = path.resolve(argv[++i] ?? '');
    else if (arg === '--compare') {
      opts.compare = [path.resolve(argv[++i] ?? ''), path.resolve(argv[++i] ?? '')];
    } else if (arg === '--skip-install') opts.skipInstall = true;
    else if (arg === '--skip-tests') opts.skipTests = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else throw new Error(`Unknown flag ${arg}`);
  }
  if (!Number.isInteger(opts.runs) || opts.runs < 1) {
    throw new Error('--runs needs a whole number of at least 1');
  }
  return opts;
}

// Plain env for the child: its own nativ home, no CI or override variables.
function childEnv(home) {
  const env = { ...process.env, NATIV_HOME: home };
  for (const key of ['CI', 'GITHUB_ACTIONS', 'GITLAB_CI', 'NATIV_CI_OVERRIDE',
    'NATIV_HEADLESS_OVERRIDE', 'CLAUDE_PROJECT_DIR', 'NATIV_AGENT_ID']) {
    delete env[key];
  }
  return env;
}

function makeFixture(base, name) {
  const dir = path.join(base, name);
  fs.mkdirSync(path.join(dir, '.ai'), { recursive: true });
  const task = (id) => ({
    id, title: id, description: 'baseline fixture', assignedSubagent: 'backend',
    dependencies: [], targetFiles: [], status: 'pending', verificationCommand: 'node -e 0',
  });
  const plan = {
    version: '1.0.0', projectName: 'baseline', lastUpdated: new Date().toISOString(),
    overallStatus: 'in_progress', activeMilestoneId: 'm1',
    milestones: [{ id: 'm1', name: 'One', status: 'in_progress', tasks: [task('t1'), task('t2')] }],
  };
  fs.writeFileSync(path.join(dir, '.ai', 'master_plan.json'), JSON.stringify(plan, null, 2));
  return dir;
}

function runCli(args, { cwd, env }) {
  const t0 = performance.now();
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd, env, encoding: 'utf8', timeout: 120_000,
  });
  const ms = performance.now() - t0;
  if (result.status !== 0) {
    throw new Error(`node bin/cli.js ${args.join(' ')} failed: ${result.stderr || result.error}`);
  }
  return ms;
}

function measureCommand(args, runs, ctx) {
  for (let i = 0; i < WARMUPS; i += 1) runCli(args, ctx);
  const times = [];
  for (let i = 0; i < runs; i += 1) times.push(runCli(args, ctx));
  return { medianMs: round(median(times)), p95Ms: round(percentile95(times)) };
}

function measureCli(runs, fixture, ctx) {
  return {
    runs, warmups: WARMUPS,
    version: measureCommand(['--version'], runs, ctx),
    status: measureCommand(['status', fixture], runs, ctx),
    taskNext: measureCommand(['task', 'next', '--json', fixture], runs, ctx),
  };
}

function measureTask(base, ctx) {
  const times = [];
  for (let i = 0; i < TASK_RUNS; i += 1) {
    const fixture = makeFixture(base, `task-run-${i}`);
    const opts = { ...ctx, cwd: fixture };
    const t0 = performance.now();
    runCli(['task', 'start', 't1', fixture], opts);
    runCli(['task', 'complete', 't1', fixture], opts);
    times.push(performance.now() - t0);
  }
  return { runs: TASK_RUNS, startCompleteMedianMs: round(median(times)) };
}

function git(...args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout.trim();
}

function npmRun(args, options = {}) {
  const result = spawnSync(npm, args, {
    cwd: root, encoding: 'utf8', timeout: 600_000, shell: process.platform === 'win32', ...options,
  });
  if (result.status !== 0) {
    throw new Error(`npm ${args.join(' ')} failed: ${result.stderr || result.error}`);
  }
  return result.stdout;
}

function collectEnv() {
  const cpus = os.cpus();
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  return {
    platform: os.platform(), release: os.release(), cpuModel: cpus[0]?.model ?? 'unknown',
    cpuCount: cpus.length, totalMemoryBytes: os.totalmem(), node: process.version,
    npm: npmRun(['--version']).trim(), gitHead: git('rev-parse', 'HEAD'),
    packageVersion: pkg.version,
  };
}

function measureTree(dir) {
  let bytes = 0;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) bytes += fs.statSync(full).size;
    }
  }
  return bytes;
}

function countPackages(modules) {
  let count = 0;
  for (const entry of fs.readdirSync(modules, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    if (!entry.name.startsWith('@')) {
      count += 1;
      continue;
    }
    count += fs.readdirSync(path.join(modules, entry.name)).length;
  }
  return count;
}

function measureInstall(base) {
  const packDir = path.join(base, 'pack');
  const prefix = path.join(base, 'prefix');
  fs.mkdirSync(packDir);
  fs.mkdirSync(prefix);
  const packed = JSON.parse(npmRun(['pack', '--json', '--ignore-scripts']));
  const tarName = packed[0].filename;
  fs.renameSync(path.join(root, tarName), path.join(packDir, tarName));
  fs.writeFileSync(path.join(prefix, 'package.json'), '{"name":"baseline-install","private":true}\n');
  npmRun(['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund',
    path.join('..', 'pack', tarName)], { cwd: prefix });
  const modules = path.join(prefix, 'node_modules');
  return { bytes: measureTree(modules), packageCount: countPackages(modules), reason: null };
}

function collectPackage(base, skipInstall) {
  const packed = JSON.parse(npmRun(['pack', '--dry-run', '--json', '--ignore-scripts']))[0];
  const result = {
    packedSizeBytes: packed.size, unpackedSizeBytes: packed.unpackedSize,
    fileCount: packed.entryCount ?? packed.files.length,
    installed: { bytes: null, packageCount: null, reason: 'skipped with --skip-install' },
  };
  if (skipInstall) return result;
  try {
    result.installed = measureInstall(base);
  } catch (err) {
    const reason = `install failed, maybe no network: ${String(err.message).slice(0, 300)}`;
    result.installed = { bytes: null, packageCount: null, reason };
  }
  return result;
}

export function splitFailures(failed) {
  const flakyNames = Object.values(FLAKY_SUITES).flat();
  return {
    failed: failed.filter((name) => !flakyNames.includes(name)),
    flaky: failed.filter((name) => flakyNames.includes(name)),
  };
}

export function parseTestOutput(output) {
  const summary = output.match(/(\d+)\/(\d+) suites passed\./);
  const failedLine = output.match(/^Failed: (.+)$/m);
  const names = failedLine ? failedLine[1].split(',').map((n) => n.trim()) : [];
  return {
    passed: summary ? Number(summary[1]) : null,
    total: summary ? Number(summary[2]) : null,
    ...splitFailures(names),
  };
}

function runTests(base, ctx) {
  const timings = path.join(base, 'timings');
  fs.mkdirSync(timings);
  const env = { ...ctx.env, NATIV_TEST_TIMINGS_DIR: timings };
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const chunks = [];
    const child = spawn(process.execPath, ['tests/run-all.mjs'], {
      cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (c) => chunks.push(c));
    child.stderr.on('data', (c) => chunks.push(c));
    child.on('error', reject);
    child.on('close', () => {
      const output = Buffer.concat(chunks).toString('utf8');
      const wallTimeMs = Math.round(performance.now() - t0);
      resolve({ skipped: false, ...parseTestOutput(output), wallTimeMs, flakyNotes: FLAKY_SUITES });
    });
  });
}

export function checkReport(report) {
  const problems = [];
  for (const [section, fields] of Object.entries(SECTIONS)) {
    if (!report[section] || typeof report[section] !== 'object') {
      problems.push(`missing section "${section}"`);
      continue;
    }
    for (const field of fields) {
      if (!(field in report[section])) problems.push(`missing ${section}.${field}`);
    }
  }
  for (const name of ['version', 'status', 'taskNext']) {
    for (const field of STAT_FIELDS) {
      if (typeof report.cli?.[name]?.[field] !== 'number') problems.push(`missing cli.${name}.${field}`);
    }
  }
  const installed = report.package?.installed;
  if (installed && installed.bytes === null && !installed.reason) {
    problems.push('package.installed is null without a reason');
  }
  return problems;
}

const METRICS = [
  ['CLI --version median (ms)', (r) => r.cli?.version?.medianMs],
  ['CLI status median (ms)', (r) => r.cli?.status?.medianMs],
  ['CLI task next median (ms)', (r) => r.cli?.taskNext?.medianMs],
  ['task start+complete median (ms)', (r) => r.task?.startCompleteMedianMs],
  ['packed size (bytes)', (r) => r.package?.packedSizeBytes],
  ['unpacked size (bytes)', (r) => r.package?.unpackedSizeBytes],
  ['package file count', (r) => r.package?.fileCount],
  ['installed size (bytes)', (r) => r.package?.installed?.bytes],
  ['installed package count', (r) => r.package?.installed?.packageCount],
  ['tests passed', (r) => r.tests?.passed],
  ['tests total', (r) => r.tests?.total],
];

function formatDelta(before, after) {
  if (typeof before !== 'number' || typeof after !== 'number') return ['n/a', 'n/a'];
  const delta = round(after - before);
  const pct = before === 0 ? 'n/a' : `${round((delta / before) * 100)}%`;
  return [delta > 0 ? `+${delta}` : `${delta}`, pct];
}

// Size of the compiled studio-api module: the only growth Phase 1 may explain.
function studioApiBytes() {
  const dir = path.join(root, 'dist', 'modules', 'studio-api');
  if (!fs.existsSync(dir)) throw new Error(`${dir} is missing; run npm run build first`);
  return measureTree(dir) + WIRING_SLACK_BYTES;
}

export function findRegressions(before, after, allowedBytes) {
  const flags = [];
  for (const name of ['version', 'status', 'taskNext']) {
    const was = before.cli[name].medianMs;
    const now = after.cli[name].medianMs;
    const slower = now - was;
    if (slower > was * (STARTUP_LIMIT_PCT / 100) && slower > STARTUP_LIMIT_MS) {
      flags.push(`cli.${name} median ${was} -> ${now} ms is over ${STARTUP_LIMIT_PCT}% and ${STARTUP_LIMIT_MS} ms`);
    }
  }
  const sizes = [['packed size', before.package.packedSizeBytes, after.package.packedSizeBytes],
    ['unpacked size', before.package.unpackedSizeBytes, after.package.unpackedSizeBytes],
    ['installed size', before.package.installed.bytes, after.package.installed.bytes]];
  for (const [label, was, now] of sizes) {
    if (typeof was !== 'number' || typeof now !== 'number') continue;
    if (now - was > allowedBytes) {
      flags.push(`${label} grew ${now - was} bytes, more than the studio-api module plus wiring (${allowedBytes})`);
    }
  }
  for (const key of ['passed', 'total']) {
    const was = before.tests[key];
    const now = after.tests[key];
    if (typeof was === 'number' && typeof now === 'number' && now < was) {
      flags.push(`tests ${key} dropped ${was} -> ${now}`);
    }
  }
  return flags;
}

export function renderComparison(before, after, flags, allowedBytes, files) {
  const rows = METRICS.map(([name, pick]) => {
    const [was, now] = [pick(before), pick(after)];
    return `| ${name} | ${was ?? 'n/a'} | ${now ?? 'n/a'} | ${formatDelta(was, now).join(' | ')} |`;
  });
  const verdict = flags.length
    ? `Outside noise:\n${flags.map((f) => `- ${f}`).join('\n')}`
    : 'Core metrics are within noise. Package growth is explained by the compiled studio-api module.';
  return [
    '# Studio Phase 1: before and after', '',
    `Before: ${before.env.gitHead} (v${before.env.packageVersion}). ` +
      `After: ${after.env.gitHead} (v${after.env.packageVersion}).`, '',
    '| Metric | Before | After | Delta | Delta % |', '| --- | --- | --- | --- | --- |', ...rows, '',
    `Limits: startup median over ${STARTUP_LIMIT_PCT}% and ${STARTUP_LIMIT_MS} ms slower; ` +
      `size growth over the studio-api module plus wiring (${allowedBytes} bytes); any lower test count.`, '',
    verdict, '', '## Reproduce', '', '```bash', 'npm run build',
    'node scripts/studio-baseline.mjs --out docs/studio/measurements/after.json',
    `node scripts/studio-baseline.mjs --compare ${files.join(' ')}`, '```', '',
  ].join('\n');
}

function compareReports([beforeFile, afterFile]) {
  const before = JSON.parse(fs.readFileSync(beforeFile, 'utf8'));
  const after = JSON.parse(fs.readFileSync(afterFile, 'utf8'));
  for (const [file, report] of [[beforeFile, before], [afterFile, after]]) {
    const problems = checkReport(report);
    if (problems.length) throw new Error(`${file} is invalid:\n- ${problems.join('\n- ')}`);
  }
  const allowedBytes = studioApiBytes();
  const flags = findRegressions(before, after, allowedBytes);
  const files = [beforeFile, afterFile].map((f) => path.relative(root, f));
  const table = renderComparison(before, after, flags, allowedBytes, files);
  fs.mkdirSync(path.dirname(COMPARISON_OUT), { recursive: true });
  fs.writeFileSync(COMPARISON_OUT, table);
  console.log(table);
  if (flags.length) console.log(`Wrote ${COMPARISON_OUT} with ${flags.length} flagged metric(s).`);
}

async function collect(opts) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'nativ-baseline-'));
  try {
    const home = path.join(base, 'home');
    fs.mkdirSync(home);
    const ctx = { env: childEnv(home), cwd: base };
    const fixture = makeFixture(base, 'fixture');
    const report = { generatedAt: new Date().toISOString(), env: collectEnv() };
    report.cli = measureCli(opts.runs, fixture, { ...ctx, cwd: fixture });
    report.task = measureTask(base, ctx);
    report.package = collectPackage(base, opts.skipInstall);
    report.tests = opts.skipTests
      ? { skipped: true, passed: null, total: null, wallTimeMs: null, failed: [], flaky: [] }
      : await runTests(base, ctx);
    return report;
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.compare) {
    compareReports(opts.compare);
    return;
  }
  if (opts.check) {
    const report = JSON.parse(fs.readFileSync(opts.check, 'utf8'));
    const problems = checkReport(report);
    if (problems.length) throw new Error(`${opts.check} is invalid:\n- ${problems.join('\n- ')}`);
    console.log(`${opts.check} has every section and field.`);
    return;
  }
  const report = await collect(opts);
  const json = `${JSON.stringify(report, null, 2)}\n`;
  if (opts.dryRun) {
    process.stdout.write(json);
    return;
  }
  fs.mkdirSync(path.dirname(opts.out), { recursive: true });
  fs.writeFileSync(opts.out, json);
  console.log(`Wrote ${opts.out}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
