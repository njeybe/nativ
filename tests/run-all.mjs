// Runs every suite even after one fails, then reports all failures.
// `node tests/run-all.mjs studio` runs the matching suites.
// NATIV_TEST_TIMINGS_DIR (tests only) writes test-timings.json there, not to project state.
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { performance } from 'node:perf_hooks';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { JOB_SUITES } from './helpers/job-suites.mjs';
import {
  SOLO_SUITES, STATE_DIRS, guardBaseline, newStateDirs, parseRunnerArgs, pickShard, poolSize,
  suiteCommand,
} from './helpers/suite-plan.mjs';
import { printResult, runPhases } from './helpers/suite-pool.mjs';
import { buildTimingsFile, formatSlowest, formatWallTime } from './helpers/suite-timing.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const NODE_SUITES = [
  'agent-turn-limits', 'role-registry', 'role-table', 'static-guard-roles', 'help-allowed', 'critical-list',
  'stop-rules','card-open','no-role-literals', 'lazy-commands',
  'profile-command',
  'profiles', 'task-router', 'task-fields','design-templates', 'spec-slices', 'learnings', 'learned-rules',
  'contract-generator', 'test-timings', 'suite-plan', 'suite-pool',
  'verify-gatekeeper', 'mcp-server', 'data-studio', 'fragmented-env', 'env-example-detection', 'contract-governor',
  'agent-supervisor', 'runner-enforcement-hook', 'native-tools', 'concurrency-locks',
  'task-claims', 'grants', 'grant-key-fallback', 'task-questions', 'task-next-answers',
  'answer-source', 'decide-pm', 'decide-fields', 'decide-gates','doctor-enforcement',
  'delegation-guard', 'hook-model-inject', 'contract-drift', 'evidence-pack', 'verifier-verdict', 'file-claims',
  'cursor-hooks', 'opencode-hooks', 'instruction-drift', 'risk-ranking',
  'rules-reader',
  'rules-graph',
  'rules-config', 'studio-package', 'studio-workflow',
  'rules-code',
  'rules-contracts',
  'rules-architecture',
  'rules-modules',
  'rules-baseline',
  'baseline-shrink', 'baseline-shrink-worktree', 'merge-records', 'combined-check', 'combined-history',
  'combined-line-endings', 'combined-merge',
  'combined-merge-blame', 'queue-combined-merge', 'supervisor-baseline-shrink',
  'rules-gate',
  'check-rules',
  'telemetry-engine', 'read-output-size', 'benchmark-suite', 'identity', 'activity-spawn-event',
  'event-log', 'activity-normalize', 'hook-event', 'hook-inbox-fast-path', 'hook-heartbeat', 'stop-guard',
  'hook-stop', 'auto-review', 'activity-hooks-setup', 'activity-gate-events',
  'activity-bridge', 'activity-lanes', 'activity-git-changes', 'watch-render', 'activity-feed',
  'providers', 'tier1-liaison', 'enforcement', 'enforcement-default', 'setup-doctor', 'update', 'validate',
  'plugin-manifest', 'code-shape',
  'rules-shipped',
  'acceptance-map', 'acceptance-map-plan', 'acceptance-engine',
  'acceptance-gate', 'acceptance-review', 'acceptance-behavior', 'acceptance-policy', 'acceptance-property',
  'property-output', 'property-hint', 'property-fixtures',
  'model-routing', 'notify', 'token-budget', 'transcript', 'v2-e2e',
  'taste-bundle', 'taste-digest', 'init-design', 'design-check',
  'gitignore-block', 'env-reads', 'verify-env', 'clean-tree', 'check-docs', 'portability-lint', 'm16-templates',
  'm16-e2e', 'single-startup-context', 'milestone-archive', 'archive-integration',
  'style-store', 'style-sources', 'style-measure-js', 'style-measure-python', 'style-formatters', 'style-aggregate',
  'style-scan', 'style-health', 'init-style', 'style-conflicts', 'style-status',
  'style-decide', 'style-delivery', 'style-prompt', 'style-templates', 'style-drift',
  'plan-status', 'plan-changes', 'plan-command', 'dropped-lifecycle', 'dropped-readers', 'mcp-plan-propose',
  'plan-change-gate', 'studio-session', 'studio-plan-changes-api', 'studio-plan-changes-ui', 'studio-dropped-ui',
  'studio-launch', 'studio-api-contract',
  'gate-attempts', 'gate-encoding', 'decider-records', 'activity-decision-event', 'plan-change-files', 'review-digest',
  'review-packet', 'review-packet-gate', 'review-run', 'review-undo', 'review-command', 'triage-digest',
  'studio-digest-api', 'studio-decide-api', 'review-wording', 'style-decider', 'plan-change-proposer',
  'release-attempts', 'triage-digest-read-error', 'plan-edit', 'plan-agree',
  'plan-goals', 'drift-budget',
  'escalation-resolve', 'escalation-settle', 'escalation-pm-stage', 'owner-escalation-way-out',
  'milestone-activate', 'architect-verbs-guard',
  'documenter-role',
  'documenter-validate', 'release-plan', 'release-classify', 'release-prepare', 'role-scopes', 'web-guard',
  'playbook', 'review-split',
  'review-consistency', 'approval-policy', 'pm-proposal-review','runner-prompt-delivery', 'style-slice',
  'activity-queue-events', 'activity-scorecard-events', 'complete-blocked', 'documenter-tools',
  'finding-command', 'h9-paths', 'mcp-complete-worktree', 'milestone-branch', 'milestone-check-findings',
  'milestone-rules',
  'milestone-verdict-prompt', 'milestone-finish', 'module-split', 'orchestrator', 'queue-command',
  'queue-pause-handoff', 'queue-questions', 'queue-runner', 'runner-limit', 'runner-verify-event', 'scorecard-command',
  'scorecard-fold', 'scorecard-refresh', 'scorecard-rollup', 'status-scorecard', 'stop-flag',
  'studio-scorecard-api', 'supervisor-pause', 'task-fixes', 'telemetry-attempts', 'triage-calibration',
  'undo-combined', 'verify-attempt-facts', 'verify-timeout-wiring', 'verify-timeout',
  'violation-attribution', 'worktree-escape',
  'usage-window', 'scorecard-unstarted', 'scorecard-not-recorded', 'helper-attribution',
  'helper-lanes', 'score-tasks-completed', 'queue-owner-controls',
  'holder-preference', 'model-discovery', 'model-prices', 'model-tiers', 'models-command',
  'provider-access-antigravity', 'provider-access', 'provider-antigravity', 'provider-connect',
  'provider-gemini-claude', 'provider-login', 'provider-openai', 'provider-registry', 'provider-spawn',
  'provider-error-text',
  'role-check', 'scorecard-archived-doer', 'settings', 'unknown-price',
  'agent-env', 'credential-read-guard', 'shell-edit-guard', 'credential-store', 'generic-key-check',
  'hook-credential-guard', 'network-egress', 'no-secret-sinks', 'plan-command-retires',
  'plan-retires-tests-approve', 'plan-retires-tests', 'provider-api-key', 'provider-store-down', 'provider-disconnect',
  'redact-keys', 'release-config', 'review-retires-tests', 'task-start-commit',
  'test-integrity-retire', 'test-review-complete', 'store-block', 'resolve-keeps-notes', 'skip-plan-check-flag',
  'claude-plugins', 'skill-discover','skill-map', 'task-skills-field', 'task-next-skills', 'task-next-plugin-skills',
  'agent-frontmatter', 'doctor-providers', 'native-model-defaults', 'no-hardcoded-models',
  'queue-resume-claim', 'role-model-callers', 'role-run-env', 'role-run-provider', 'role-system-prompt',
  'scorecard-group-keys',
  'scorecard-no-unknown', 'settings-consumers', 'settings-cooldown', 'settings-timeouts',
  'antigravity-hooks-setup', 'antigravity-session-map', 'codex-hooks-setup', 'doctor-antigravity',
  'doctor-hooks', 'gemini-hooks-setup', 'hook-check-dialects', 'hook-context-dialects',
  'hook-dialect-antigravity', 'hook-dialect', 'hook-event-cli-flag', 'hook-event-dialects',
  'hook-inbox-antigravity', 'hook-inbox', 'inbox-fallback', 'inbox-owner-event', 'inbox',
  'managed-history',
  'setup-cli-detection', 'setup-cli-options',
  'attention', 'auth-pause', 'benchmarks-summary', 'codex-trust', 'home-stats', 'lane-provider',
  'launcher-antigravity', 'launcher-claude-api', 'launcher-claude', 'launcher-codex',
  'launcher-gemini-api', 'launcher-gemini', 'launcher-openai-api', 'launcher-select',
  'owner-pause-step-wiring', 'owner-pause-step', 'review-bulk', 'runner-inbox',
  'supervisor-launch', 'transcript-capture', 'providers-key-source',
  'attention-move-provider', 'studio-refresh-provider', 'studio-route-gaps', 'studio-log-backfill',
  'studio-worktree-guard', 'studio-route-guard',
  'transcript-check-status', 'transcript-writers', 'verify-full-suite-timeout', 'module-map', 'module-entries',
  'known-failures', 'dev-link', 'command-records', 'command-registry', 'role-consumers',
  'hook-read-matcher', 'public-surface', 'hook-selftest', 'cli-entry', 'task-change-snapshot',
  'release-new-start',
  'task-complete-scope', 'refactor-gate', 'run-count',
  'command-paths', 'config-safety-hooks', 'config-safety', 'directive-delivery',
  'finding-harness-gap', 'gate-false-pass', 'golden-fixtures', 'grant-e2e', 'hook-unregistered',
  'local-agents-refresh', 'pack-proof', 'pack-schema', 'pack-linters', 'pipeline-tasks-model',
  'plan-verify-command', 'plugin-bundle', 'plugin-init-command', 'plugin-release',
  'scorecard-time-view', 'setup-no-project-files', 'setup-plugin-step', 'setup-user-deny-mirror',
  'suite-registry', 'task-next-by-id', 'task-next-empty',
  'task-show-brief', 'test-integrity-merge', 'language-format', 'language-counts', 'language-warn',
  'language-comments',
  'timing-events', 'user-deny-mirror',
  'source-views', 'test-compare', 'runner-config', 'test-review', 'weakening-table', 'evidence-tests',
  'verify-event-codes', 'worker-brief', 'suite-registry', 'suite-timing', 'run-all-state-guard',
  'init-stray-settings', 'codex-mcp', 'codex-mcp-setup', 'init-template-values',
  'update-template-values', 'held-proposals-list',
  'asset-dir-single-builder', 'finding-answer', 'gate-main-checkout', 'override-lifted',
  'project-checks', 'triage-pending-stage', 'verify-skips-dropped', 'worker-brief-worktree',
  'worktree-shell-escape',
  'delegate-command', 'delegation', 'delegation-decide', 'delegation-lessons', 'delegation-status',
  'module-new-files',
  'owner-profile', 'studio-boundaries', 'package-contents', 'cli-no-studio',
  'feature-map', 'feature-map-store', 'journey-map', 'journey-settings', 'journey-driver',
  'journey-artifacts', 'journey-run', 'journey-stale', 'journey-text', 'journey-text-callers',
  'journey-login', 'journey-save', 'journey-evidence', 'journey-followup', 'journey-guides', 'journey-warning',
  ...JOB_SUITES,
];
const TSX_SUITES = [
  'hotspots',
  'plan-modules',
  'property-invariants',
  'refactor-completion',
  'refactor-journey',
  'refactor-proposal',
  'studio-new-launch',
  'studio-proofs-routes',
  'studio-key-leak',
  'studio-example-explanations',
  'worktree-lifecycle', 'command-deprecation', 'milestone-check',
  'scorecard-agreement', 'starter-plan', 'starter-checks', 'change-kind', 'judge-milestone', 'lesson-retire', 'routing-catalog',
  'business-report', 'usage-breakdown',
  'routing-shadow', 'settings-set', 'task-next-root', 'task-size', 'module-map-format',
  'where-forget', 'migrate', 'migrate-cleanup', 'worktree-outside',
  'migrate-append-only', 'migrate-remove-atomic', 'migrate-trash-posix','migrate-exclude', 'doctor-external',
  'external-no-intree', 'db-diff-fk',
  'explain-writer',
  'plan-store', 'plan-save-failure', 'plan-save-callers', 'plan-save-recovery', 'plan-save-retry',
  'plan-store-complete', 'escalation-store', 'explanations', 'settings-write', 'parts', 'part-gate',
  'explain-requests', 'explain-templates', 'task-outcome',
  'part-gate-all', 'parts-command', 'pm-scaffold', 'pm-score', 'canaries',
  'parts-templates', 'init-lite', 'caller', 'parallel-picks', 'models-suggest', 'check-quick',
  'scorecard-by-effort', 'scorecard-effort', 'scorecard-effort-wiring', 'chat-lane-effort',
  'check-quick-followups', 'scorecard-trends',
  'bench-trend-wiring', 'path-match',
  'parts-cli', 'session-parts', 'db-driver-missing',
  'playbook-parts-text', 'task-size-warning',
  'db-driver-prefix', 'eval-judge', 'eval-calibration', 'benchmark-evals', 'eval-wiring',
  'studio-pipeline-api', 'studio-explain-api', 'studio-light-ui', 'studio-deprecation', 'studio-shell', 'studio-home', 'studio-tasks-view', 'studio-flow',
  'studio-team', 'studio-e2e-shell', 'studio-e2e-tasks', 'studio-e2e-flow', 'studio-e2e-home', 'studio-e2e-agents',
  'studio-brand', 'studio-topbar', 'studio-frame', 'studio-inspector', 'studio-worktrees',
  'studio-activity-api', 'studio-activity-shell', 'studio-activity-inspector',
  'studio-review-shell', 'studio-review-ui', 'studio-review-risk', 'inspector-diff-bookkeeping', 'studio-home-review',
  'studio-review-sidebar',
  'studio-db-bench', 'studio-status-words',
  'studio-queue-api', 'studio-queue-ui', 'studio-scorecard-ui', 'studio-team-scorecard',
  'studio-agents-api', 'studio-agents', 'studio-attention-api', 'studio-bento-benchmarks', 'studio-bento-layout',
  'studio-bento-sidebar', 'studio-connect-api', 'studio-connect', 'studio-customize-route', 'studio-customize',
  'studio-feed-time', 'studio-home-api', 'studio-inbox-api', 'studio-message-agent', 'studio-mission-api-contract',
  'studio-models', 'studio-plan-decide', 'studio-review-bulk-api', 'studio-right-panel', 'studio-settings-api',
  'studio-tiles', 'studio-transcript-api', 'studio-transcript',
  'studio-bento-responsive', 'studio-home-queue', 'plan-check',
  'validate-strict', 'plan-check-refusal', 'module-boundaries', 'state-paths', 'state-home', 'state-external',
  'state-guard', 'state-credential-guard', 'project-id', 'run-sync',
  'undo-owners', 'entry-exports', 'app-task', 'app-plan-tools', 'app-task-actions', 'app-task-read',
  'app-usecases', 'page-registry', 'palette-commands',
  'hook-read-guard', 'parts-cli-args', 'root-external', 'worktree-markers-external',
  'state-callers-b', 'state-callers-c', 'state-callers-d', 'state-callers-e', 'state-callers-f',
  'state-callers-g', 'state-callers-h', 'state-callers-i', 'state-guard-home-wide',
  'check-suggestions', 'doctor-safety', 'lesson-baseline-stamp', 'lesson-baseline',
  'lesson-approval-baseline', 'lesson-history', 'lesson-recalculate',
  'lesson-candidates', 'lesson-confidence', 'lesson-decide', 'lesson-delivery-event',
  'lesson-draft', 'lesson-effect-scorecard', 'lesson-effect-store', 'lesson-effect-update',
  'lesson-effect', 'lesson-escalate-type', 'lesson-expiry-pass', 'lesson-fingerprint',
  'lesson-miner', 'lesson-route', 'lesson-routes', 'lesson-wiring', 'lessons-command',
  'lessons-mine-expiry', 'lite-to-full', 'pack-detect', 'scorecard-time-render', 'scorecard-time',
  'secret-coverage', 'static-guard', 'task-quick', 'timing-attempts-cli', 'timing-card-waits',
  'timing-question-waits', 'unsetup', 'validate-lite', 'worktree-diff-branch',
  'worktree-route-base', 'init-external', 'init-footprint', 'migrate-auto',
  'session-start-hints', 'state-bootstrap', 'worktree-external',
];

// Suites kept out of the run, each with the reason.
export const EXCLUDED = {
  'studio-bench-folds': 'Studio postponed',
  'studio-canvas-agents': 'Studio postponed',
  'studio-canvas-benchmarks': 'Studio postponed',
  'studio-canvas-board': 'Studio postponed',
  'studio-canvas-customize': 'Studio postponed',
  'studio-canvas-data': 'Studio postponed',
  'studio-canvas-flow': 'Studio postponed',
  'studio-canvas-home': 'Studio postponed',
  'studio-canvas-models': 'Studio postponed',
  'studio-canvas-render': 'Studio postponed',
  'studio-canvas-review': 'Studio postponed',
  'studio-canvas-sidebar': 'Studio postponed',
  'studio-canvas-tiles': 'Studio postponed',
  'studio-canvas-transcript': 'Studio postponed',
  'studio-charts': 'Studio postponed',
  'studio-commands': 'Studio postponed',
  'studio-controls': 'Studio postponed',
  'studio-fonts': 'Studio postponed',
  'studio-live-slices': 'Studio postponed',
  'studio-main-session': 'Studio postponed',
  'studio-message-live': 'Studio postponed',
  'studio-model-families': 'Studio postponed',
  'studio-provider-speed': 'Studio postponed',
  'studio-queue-menu': 'Studio postponed',
  'studio-queue-settled': 'Studio postponed',
  'studio-real-rules': 'Studio postponed',
  'studio-right-decisions': 'Studio postponed',
  'studio-right-live': 'Studio postponed',
  'studio-settings-dialog': 'Studio postponed',
  'studio-style-guard': 'Studio postponed',
  'studio-style-match': 'Studio postponed',
  'studio-tier1-dialog': 'Studio postponed',
  'studio-tokens': 'Studio postponed',
  'studio-visual-compare': 'Studio postponed',
  'studio-visual-server': 'Studio postponed',
  'studio-worktree-actions': 'Studio postponed',
  'studio-worktrees-tab': 'Studio postponed',
};

// Suites that need arguments; the lint covers all of src.
const SCOPED_SUITES = [
  { name: 'no-state-literals', args: ['src'] },
  { name: 'single-writer', args: ['--strict'] },
];

export const SUITE_NAMES = [...NODE_SUITES, ...TSX_SUITES, ...SCOPED_SUITES.map((s) => s.name)];

// Decide what one suite result means. Known failures are frozen; the list only shrinks.
export function judgeSuite(name, passed, known) {
  const isKnown = known.some((k) => k.suite === name);
  if (passed && isKnown) return 'now-passes';
  if (!passed && isKnown) return 'known-failure';
  if (!passed) return 'failed';
  return 'passed';
}

function loadKnown() {
  const file = path.join(root, 'tests', 'known-failures.json');
  return JSON.parse(readFileSync(file, 'utf8'));
}

function startupMs(cmd, args, shell) {
  const t = performance.now();
  spawnSync(cmd, args, { cwd: root, stdio: 'ignore', shell });
  return performance.now() - t;
}

// Estimate start-up once per runner kind, times the number of suites using it.
function estimateStartup(suites) {
  const nodeCount = suites.filter((s) => !s.args.includes('--import')).length;
  const tsxCount = suites.length - nodeCount;
  const node = nodeCount ? startupMs(process.execPath, ['-e', '0'], false) : 0;
  const tsx = tsxCount ? startupMs(process.execPath, ['--import', 'tsx', '-e', '0'], false) : 0;
  return Math.round(node * nodeCount + tsx * tsxCount);
}

async function timingsPath() {
  const dir = process.env.NATIV_TEST_TIMINGS_DIR;
  if (dir) return path.join(dir, 'test-timings.json');
  const { resolveState, statePath } = await import('../dist/modules/state/index.js');
  return statePath(resolveState(root), 'testTimings');
}

async function readPreviousSerialMs() {
  try {
    const prev = JSON.parse(readFileSync(await timingsPath(), 'utf8'));
    return typeof prev.serialTotalMs === 'number' ? prev.serialTotalMs : undefined;
  } catch {
    return undefined; // no earlier file, or an unreadable one
  }
}

async function writeTimings(data) {
  let out = 'test-timings.json';
  try {
    out = await timingsPath();
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(data, null, 2));
  } catch (err) {
    console.error(`Warning: could not write ${out}: ${err.message}`);
  }
}

function presentStateDirs() {
  return STATE_DIRS.filter((dir) => existsSync(path.join(root, dir)));
}

// Fail a suite that leaves .ai or .nativ in a repo that had none at start.
// Serial runs snapshot before each suite, so only the suite that made the folder is blamed.
async function runGuarded(suite, ctx, runBefore, serial) {
  const before = guardBaseline(serial, runBefore, presentStateDirs());
  const r = await runSuiteWithHome(suite, ctx);
  const added = newStateDirs(before, presentStateDirs());
  if (!added.length) return r;
  console.error(`Suite ${suite.name} left ${added.join(', ')} in the repo root.`);
  return { ...r, code: r.code || 1 };
}

// Notes kept for folders nativ does not manage live in <home>/projects/_*.
export function notesLeftBehind(home) {
  const projects = path.join(home, 'projects');
  if (!existsSync(projects)) return [];
  return readdirSync(projects).filter((name) => name.startsWith('_'));
}

// Tells the author which suite left notes and how to fix it.
export function notesFailureMessage(name, leftNotes) {
  return `Suite ${name} left notes in its nativ home (${leftNotes.join(', ')}). `
    + 'Fix: import tests/helpers/test-home.mjs in that suite.\n';
}

// One line naming the suites that left notes in their throwaway home, or null.
export function formatNotesReport(results) {
  const names = results.filter((r) => r.leftNotes && r.leftNotes.length).map((r) => r.name);
  if (!names.length) return null;
  return `Suites that left notes in their nativ home: ${names.join(', ')}`;
}

// Spawn one suite with its own throwaway nativ home, set for that child only.
export function runSuiteWithHome(suite, { cwd, env }) {
  const home = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'nativ-suite-home-')));
  return new Promise((resolve) => {
    const t0 = performance.now();
    const chunks = [];
    const finish = (code, extra = '') => {
      const leftNotes = notesLeftBehind(home);
      rmSync(home, { recursive: true, force: true });
      const ms = Math.round(performance.now() - t0);
      const mustFail = leftNotes.length > 0;
      const failure = mustFail ? notesFailureMessage(suite.name, leftNotes) : '';
      const output = Buffer.concat(chunks).toString('utf8') + extra + failure;
      const failedCode = mustFail ? code || 1 : code;
      resolve({ name: suite.name, code: failedCode, ms, output, leftNotes });
    };
    const stdio = ['ignore', 'pipe', 'pipe'];
    const childEnv = { ...env, NATIV_HOME: home };
    const child = spawn(suite.cmd, suite.args, { cwd, env: childEnv, stdio });
    child.stdout.on('data', (c) => chunks.push(c));
    child.stderr.on('data', (c) => chunks.push(c));
    child.on('error', (err) => finish(null, `Could not start ${suite.name}: ${err.message}\n`));
    child.on('close', (code) => finish(code));
  });
}

function headCommit() {
  const r = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : 'unknown';
}

async function main() {
  const { filter, serial, jobs, shard } = parseRunnerArgs(process.argv.slice(2), process.env);
  const known = loadKnown();
  const named = [
    ...NODE_SUITES.map((name) => ({ name, ...suiteCommand({ name, runner: 'node' }) })),
    ...TSX_SUITES.map((name) => ({ name, ...suiteCommand({ name, runner: 'tsx' }) })),
    ...SCOPED_SUITES.map((s) => ({
      name: s.name, ...suiteCommand({ name: s.name, runner: 'tsx', args: s.args }),
    })),
  ].filter((s) => !filter || s.name.includes(filter));
  if (filter && !named.length) {
    console.error(`No suite name contains "${filter}"; nothing was run.`);
    process.exit(1);
  }
  const suites = pickShard(named, shard);
  if (shard) console.log(`Shard ${shard.index}/${shard.count}: ${suites.length} suites`);
  if (shard && !suites.length) {
    console.error(`--shard ${shard.index}/${shard.count} selects no suites.`);
    process.exit(1);
  }

  // Strip the override, CI and host session variables so each suite sees a plain headless agent.
  // Suites that test the override or a project directory set those variables themselves.
  const env = { ...process.env };
  const HOST_KEYS = ['CI', 'GITHUB_ACTIONS', 'GITLAB_CI', 'NATIV_CI_OVERRIDE', 'NATIV_HEADLESS_OVERRIDE'];
  for (const key of [...HOST_KEYS, 'CLAUDE_PROJECT_DIR']) {
    delete env[key];
  }

  // Every suite and the node processes it starts load the credential store block.
  const blockUrl = pathToFileURL(path.join(root, 'tests', 'helpers', 'block-credential-store.mjs')).href;
  const kept = env.NODE_OPTIONS || '';
  if (!kept.includes(blockUrl)) env.NODE_OPTIONS = `${kept} --import ${blockUrl}`.trim();

  const timed = [];
  const runStart = performance.now();
  const failed = [];
  const knownFailed = [];
  const nowPass = [];
  const requested = jobs;
  const size = serial ? 1 : poolSize({
    totalMemBytes: os.totalmem(), cpus: os.cpus().length, requested,
  });
  const before = presentStateDirs();
  const results = await runPhases(suites, {
    size, solo: SOLO_SUITES, onDone: printResult,
    run: (s) => runGuarded(s, { cwd: root, env }, before, size === 1),
  });
  for (const r of results) {
    timed.push({ name: r.name, ms: r.ms, code: r.code });
    const verdict = judgeSuite(r.name, r.code === 0, known);
    if (verdict === 'failed') failed.push(r.name);
    if (verdict === 'known-failure') knownFailed.push(r.name);
    if (verdict === 'now-passes') nowPass.push(r.name);
  }

  const notesLine = formatNotesReport(results);
  if (notesLine) console.log(`\n${notesLine}`);
  console.log(`\n${suites.length - failed.length - knownFailed.length}/${suites.length} suites passed.`);
  if (knownFailed.length) console.log(`Known failures (frozen): ${knownFailed.join(', ')}`);
  if (nowPass.length) {
    console.error(`Now passes, remove it from tests/known-failures.json: ${nowPass.join(', ')}`);
  }
  if (failed.length) console.error(`Failed: ${failed.join(', ')}`);
  const totalMs = Math.round(performance.now() - runStart);
  const data = buildTimingsFile({
    commit: headCommit(), mode: size > 1 ? 'parallel' : 'serial', jobs: size, totalMs,
    startupMs: estimateStartup(suites), suites: timed,
    previousSerialMs: await readPreviousSerialMs(),
  });
  await writeTimings(data);
  for (const line of formatSlowest(data, 15)) console.log(line);
  console.log(formatWallTime(data));
  if (failed.length || nowPass.length) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
