// Pure planning helpers for the test runner.
const GB = 1024 ** 3;
const MAX_POOL = 8;

// Suites that must run alone after the parallel phase.
export const SOLO_SUITES = [
  'studio-worktree-guard', // touches the repo git state
  'm16-e2e', // writes the real state folder and git state
  'data-studio', // binds a fixed port
  'role-scopes', // passes serially, failed only beside other suites
  'plugin-bundle', // writes the real state folder; fails when run beside others
  'verify-gatekeeper', // counts clean copies in the shared temp folder
];

export const SOLO_WHEN_REGISTERED = [];

// Start a suite with the current node, never npx and never a shell.
export function suiteCommand(suite) {
  const file = `tests/test-${suite.name}.mjs`;
  const extra = suite.args || [];
  if (suite.runner === 'tsx') {
    return { cmd: process.execPath, args: ['--import', 'tsx', file, ...extra] };
  }
  return { cmd: process.execPath, args: [file, ...extra] };
}

export function poolSize({ totalMemBytes, cpus, requested }) {
  if (requested) return Math.min(MAX_POOL, Math.max(1, requested));
  const byMem = Math.floor((totalMemBytes - 2 * GB) / (1.5 * GB));
  return Math.min(MAX_POOL, Math.max(1, Math.min(cpus - 1, byMem)));
}

function parseJobs(raw) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(`--jobs needs a whole number of at least 1, got "${raw}"`);
  }
  return n;
}

export function parseRunnerArgs(argv, env) {
  const out = { filter: undefined, serial: false, jobs: undefined };
  if (env.NATIV_TEST_JOBS) out.jobs = parseJobs(env.NATIV_TEST_JOBS);
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--serial') out.serial = true;
    else if (argv[i] === '--jobs') out.jobs = parseJobs(argv[++i]);
    else if (!argv[i].startsWith('--')) out.filter = argv[i];
    else throw new Error(`Unknown runner flag ${argv[i]}`);
  }
  return out;
}

export const STATE_DIRS = ['.ai', '.nativ'];

// State folders that exist now but were absent at the start of the run.
export function newStateDirs(before, now) {
  return STATE_DIRS.filter((dir) => now.includes(dir) && !before.includes(dir));
}

// Serial: the folders present before this suite. Parallel: those from the run start.
export function guardBaseline(serial, runStart, beforeSuite) {
  return serial ? beforeSuite : runStart;
}
