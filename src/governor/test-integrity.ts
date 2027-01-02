import {
  isTestFile, languageOf, loadShippedLanguages, resolveState, statePath,
} from '../modules/state/index.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { resolveGitHead } from '../core/git-head.js';
import { RuleEvaluationResult } from '../modules/governance/index.js';
import {
  CircuitBreaker,
  type ProofCheck,
  type TestRestorationProposal,
} from './circuit-breaker.js';

export { isTestFile };

export type TestIntegrityRule =
  | 'TEST_SUITE_DELETED'
  | 'TEST_ASSERTIONS_REMOVED'
  | 'TEST_CASES_REMOVED'
  | 'TESTS_SKIPPED'
  | 'TESTS_FOCUSED'
  | 'TEST_SCRIPT_WEAKENED';

export interface TestIntegrityFinding {
  rule: TestIntegrityRule;
  /** Path relative to the project root. */
  path: string;
  detail: string;
}

export interface TestIntegrityReport extends RuleEvaluationResult {
  /** Resolved commit the working tree was compared against; null when the check was skipped. */
  baselineRef: string | null;
  /** True when the baseline came from `nativ task start` rather than falling back to HEAD. */
  baselineRecorded: boolean;
  findings: TestIntegrityFinding[];
  skippedReason?: string;
}

export interface TestSuiteMetrics {
  assertions: number;
  testCases: number;
  skipped: number;
  focused: number;
}

/** Heuristic counts with the patterns of the file's language; only deltas against the baseline matter. */
export function measureTestSuite(source: string, file: string): TestSuiteMetrics {
  const language = languageOf(file, loadShippedLanguages());
  if (!language?.tests) {
    throw new Error(`No test language claims '${file}'; its counts cannot be measured.`);
  }
  const count = (patterns: string[]) =>
    patterns.reduce((total, p) => total + (source.match(new RegExp(p, 'gm')) || []).length, 0);
  return {
    assertions: count(language.tests.assertions),
    testCases: count(language.tests.cases),
    skipped: count(language.tests.skipped),
    focused: count(language.tests.focused),
  };
}

export { resolveGitHead };

function git(targetDir: string, args: string[]): { ok: boolean; stdout: string } {
  const res = spawnSync('git', args, {
    cwd: targetDir,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  return { ok: res.status === 0, stdout: res.stdout ?? '' };
}

/** Current branch of the main checkout when `targetDir` is a linked worktree, else null. */
function mainCheckoutBranch(targetDir: string): string | null {
  const dirs = git(targetDir, ['rev-parse', '--git-dir', '--git-common-dir']).stdout.trim().split('\n');
  if (dirs.length < 2) return null;
  const [gitDir, commonDir] = dirs.map((d) => path.resolve(targetDir, d.trim()));
  if (gitDir === commonDir) return null;
  const branch = git(path.dirname(commonDir), ['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim();
  return branch && branch !== 'HEAD' ? branch : null;
}

/**
 * Base-branch test changes brought in by a merge or fast-forward are not the task's.
 * When the baseline leads up to the merge-base with the main checkout's branch, compare
 * against that merge-base; the task's own commits stay visible in that diff.
 */
function skipMergedInChanges(targetDir: string, baseline: string): string {
  const branch = mainCheckoutBranch(targetDir);
  if (!branch) return baseline;
  const base = git(targetDir, ['merge-base', 'HEAD', branch]).stdout.trim();
  if (!base) return baseline;
  const descends = git(targetDir, ['merge-base', '--is-ancestor', baseline, base]);
  return descends.ok ? base : baseline;
}

/** Why the check is switched off by the project's profile or settings; null when it runs. */
export function integrityOffReason(targetDir: string): string | null {
  try {
    const cfgPath = statePath(resolveState(targetDir), 'config');
    if (fs.existsSync(cfgPath)) {
      const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (raw.testIntegrity === 'off' || raw.profile === 'prototype') {
        return 'Test integrity check disabled by profile or testIntegrity: off';
      }
    }
  } catch {
    // Non-fatal
  }
  return null;
}

/** Text of a file at the baseline commit; null when there is no baseline or the commit lacks it. */
export function textAtBaseline(targetDir: string, baseline: string | null, file: string): string | null {
  if (!baseline) return null;
  const res = git(targetDir, ['show', `${baseline}:./${file}`]);
  return res.ok ? res.stdout : null;
}

/** One changed path: the status letter, the path before and the path after. A new file is `A`. */
export interface ChangedPath {
  kind: string;
  from: string;
  to: string;
}

/** What the task changed since its start; `skippedReason` says why nothing could be listed. */
export interface TaskChanges {
  baseline: string | null;
  baselineRecorded: boolean;
  files: ChangedPath[];
  skippedReason?: string;
}

/** The commit the task started from, and every path changed or added since then, new files included. */
export function taskChanges(targetDir: string, taskId: string): TaskChanges {
  const none = (skippedReason: string, baseline: string | null = null, recorded = false): TaskChanges => ({
    baseline,
    baselineRecorded: recorded,
    files: [],
    skippedReason,
  });
  if (!git(targetDir, ['rev-parse', '--is-inside-work-tree']).ok) {
    return none('Not a git repository; test integrity cannot be checked.');
  }
  const recorded = CircuitBreaker.getBaseline(targetDir, taskId);
  const recordedValid = recorded ? git(targetDir, ['cat-file', '-e', `${recorded}^{commit}`]).ok : false;
  const startRef = recordedValid ? recorded! : resolveGitHead(targetDir);
  const baseline = startRef ? skipMergedInChanges(targetDir, startRef) : null;
  if (!baseline) return none('Repository has no commits yet; nothing to protect.');

  // -z: git would quote a name with non-ASCII letters, and then no rule could read it.
  const diff = git(targetDir, ['diff', '--name-status', '-z', '-M', '--relative', baseline, '--']);
  if (!diff.ok) return none(`Could not diff against ${baseline}.`, baseline, recordedValid);
  // A file nothing has staged is new to the task too; git diff does not list it.
  const added = git(targetDir, ['ls-files', '--others', '--exclude-standard', '-z']);
  if (!added.ok) return none('Could not list the new files.', baseline, recordedValid);
  const files = [...parseNameStatus(diff.stdout), ...newFiles(added.stdout)];
  return { baseline, baselineRecorded: recordedValid, files };
}

/** Fields of `git diff --name-status -z`: a status, then its path, or two paths after a rename. */
function parseNameStatus(text: string): ChangedPath[] {
  const fields = text.split('\0');
  const changes: ChangedPath[] = [];
  let at = 0;
  while (at < fields.length - 1) {
    const width = /^[RC]/.test(fields[at]) ? 2 : 1;
    const paths = fields.slice(at + 1, at + 1 + width);
    changes.push({ kind: fields[at][0], from: paths[0], to: paths[paths.length - 1] });
    at += 1 + width;
  }
  return changes;
}

/** Paths of `git ls-files --others -z`: files git does not track yet, each one added. */
function newFiles(text: string): ChangedPath[] {
  return text.split('\0')
    .filter((file) => file !== '')
    .map((file) => ({ kind: 'A', from: file, to: file }));
}

/** Test files and test-named scripts referenced by `package.json` test scripts. */
function testScriptReferences(packageJson: string): { scripts: Set<string>; files: Set<string> } {
  const scripts = new Set<string>();
  const files = new Set<string>();
  try {
    const pkg = JSON.parse(packageJson);
    for (const [name, command] of Object.entries<string>(pkg?.scripts ?? {})) {
      if (!/^(?:pre|post)?test(?:[:_-]|$)/.test(name) || typeof command !== 'string') continue;
      scripts.add(name);
      for (const token of command.split(/[\s;&|'"]+/)) {
        if (token && isTestFile(token)) files.add(token.replace(/\\/g, '/').replace(/^\.\//, ''));
      }
    }
  } catch {
    // Unparseable package.json: nothing to compare.
  }
  return { scripts, files };
}

function normalizePath(file: string): string {
  return file.replace(/\\/g, '/').replace(/^\.\//, '');
}

/** Test files the task names in retiresTests; empty when the plan or task cannot be read. */
function readRetiredTests(targetDir: string, taskId: string): Set<string> {
  try {
    const raw = fs.readFileSync(statePath(resolveState(targetDir), 'plan'), 'utf8');
    const plan = JSON.parse(raw);
    const tasks: Array<{ id?: string; retiresTests?: unknown }> = (plan.milestones ?? []).flatMap(
      (m: { tasks?: unknown[] }) => m.tasks ?? [],
    );
    const list = tasks.find((t) => t.id === taskId)?.retiresTests;
    if (!Array.isArray(list)) return new Set();
    return new Set(list.filter((p): p is string => typeof p === 'string').map(normalizePath));
  } catch {
    return new Set(); // strict: an unreadable plan retires nothing
  }
}

function quoteArg(value: string): string {
  return /^[\w./@:-]+$/.test(value) ? value : `"${value.replace(/"/g, '\\"')}"`;
}

/**
 * Enforces that a task never deletes or weakens the test suites that existed
 * when it started: no deleted test files, no fewer assertions or cases, no new
 * skip/only markers, and no test files dropped from package.json test scripts.
 */
export class TestIntegrityGuard {
  static evaluate(targetDir: string, taskId: string): TestIntegrityReport {
    const pass = (skippedReason?: string, baselineRef: string | null = null, baselineRecorded = false): TestIntegrityReport => ({
      approved: true,
      blastRadius: 'LOW_ADDITIVE',
      ruleId: skippedReason ? 'TEST_INTEGRITY_SKIPPED' : 'TEST_INTEGRITY_OK',
      message: skippedReason ?? 'Existing test suites are intact.',
      violations: [],
      baselineRef,
      baselineRecorded,
      findings: [],
      ...(skippedReason ? { skippedReason } : {}),
    });

    const off = integrityOffReason(targetDir);
    if (off) return pass(off);

    const changes = taskChanges(targetDir, taskId);
    if (changes.skippedReason) {
      return pass(changes.skippedReason, changes.baseline, changes.baselineRecorded);
    }
    const { baseline, baselineRecorded } = changes;

    const findings: TestIntegrityFinding[] = [];
    const retired = readRetiredTests(targetDir, taskId);
    const baselineSource = (file: string) => textAtBaseline(targetDir, baseline, file);

    for (const { kind, from, to } of changes.files) {
      if (kind === 'D' && isTestFile(from)) {
        if (retired.has(normalizePath(from))) continue;
        findings.push({ rule: 'TEST_SUITE_DELETED', path: from, detail: `Test file '${from}' was deleted.` });
        continue;
      }
      if (kind === 'R' && isTestFile(from) && !isTestFile(to)) {
        findings.push({ rule: 'TEST_SUITE_DELETED', path: from, detail: `Test file '${from}' was moved out of the suite to '${to}'.` });
        continue;
      }

      if ((kind === 'M' || kind === 'R') && isTestFile(to)) {
        const before = baselineSource(from);
        let after: string | null = null;
        try {
          after = fs.readFileSync(path.join(targetDir, to), 'utf8');
        } catch {
          // Unreadable now: treat like a deletion.
        }
        if (before === null) continue;
        if (after === null) {
          findings.push({ rule: 'TEST_SUITE_DELETED', path: to, detail: `Test file '${to}' can no longer be read.` });
          continue;
        }
        // Old text counts in its own language when it was a test, so a rename cannot hide removals.
        const beforeFile = isTestFile(from) ? from : to;
        const was = measureTestSuite(before, beforeFile);
        const now = measureTestSuite(after, to);
        if (now.assertions < was.assertions) {
          findings.push({ rule: 'TEST_ASSERTIONS_REMOVED', path: to, detail: `'${to}' went from ${was.assertions} to ${now.assertions} assertions.` });
        }
        if (now.testCases < was.testCases) {
          findings.push({ rule: 'TEST_CASES_REMOVED', path: to, detail: `'${to}' went from ${was.testCases} to ${now.testCases} test cases.` });
        }
        if (now.skipped > was.skipped) {
          findings.push({ rule: 'TESTS_SKIPPED', path: to, detail: `'${to}' added ${now.skipped - was.skipped} skip/todo marker(s).` });
        }
        if (now.focused > was.focused) {
          findings.push({ rule: 'TESTS_FOCUSED', path: to, detail: `'${to}' added ${now.focused - was.focused} .only marker(s), silencing the rest of the suite.` });
        }
      }

      if (kind === 'M' && to === 'package.json') {
        const before = baselineSource('package.json');
        let after = '';
        try {
          after = fs.readFileSync(path.join(targetDir, 'package.json'), 'utf8');
        } catch {
          // Treated as an empty package.json below.
        }
        if (before !== null) {
          const was = testScriptReferences(before);
          const now = testScriptReferences(after);
          const droppedScripts = [...was.scripts].filter((s) => !now.scripts.has(s));
          const droppedFiles = [...was.files].filter((f) => !now.files.has(f));
          if (droppedScripts.length || droppedFiles.length) {
            findings.push({
              rule: 'TEST_SCRIPT_WEAKENED',
              path: 'package.json',
              detail: `package.json test scripts dropped ${[...droppedScripts.map((s) => `script '${s}'`), ...droppedFiles].join(', ')}.`,
            });
          }
        }
      }
    }

    if (!findings.length) return pass(undefined, baseline, baselineRecorded);
    return {
      approved: false,
      blastRadius: 'HIGH_DESTRUCTIVE',
      ruleId: 'TEST_INTEGRITY_VIOLATION',
      message: `Task changes would delete or weaken ${findings.length === 1 ? 'an existing test suite' : `existing test suites (${findings.length} findings)`}.`,
      violations: findings.map((f) => `${f.rule}: ${f.detail}`),
      baselineRef: baseline,
      baselineRecorded,
      findings,
    };
  }

  /**
   * Proposal to restore every flagged file from the baseline, with proof that
   * each baseline blob exists and what the restored suite measures.
   */
  static proposeRestoration(targetDir: string, report: TestIntegrityReport): TestRestorationProposal | null {
    if (report.approved || !report.baselineRef) return null;
    const started = Date.now();
    const files = [...new Set(report.findings.map((f) => f.path))];
    const baseline = report.baselineRef;

    const checks: ProofCheck[] = files.map((file) => {
      const blob = git(targetDir, ['show', `${baseline}:./${file}`]);
      if (!blob.ok) return { name: `baseline:${file}`, passed: false, detail: `No copy of '${file}' at ${baseline.slice(0, 12)}` };
      if (!isTestFile(file)) return { name: `baseline:${file}`, passed: true, detail: `Baseline copy available (${blob.stdout.length} bytes)` };
      const m = measureTestSuite(blob.stdout, file);
      return {
        name: `baseline:${file}`,
        passed: true,
        detail: `Restores ${m.assertions} assertions and ${m.testCases} test cases (${m.skipped} skipped, ${m.focused} focused)`,
      };
    });

    return {
      kind: 'restore_tests',
      proposalId: `heal-${crypto.randomUUID().slice(0, 8)}`,
      strategy: 'restore_test_suite',
      rationale: 'Restore the flagged test files from the task baseline, then make the implementation pass the original suite.',
      requiresHumanApproval: true,
      candidatesEvaluated: 1,
      verificationProof: {
        isolated: true,
        method: 'baseline_blob_check',
        passed: checks.length > 0 && checks.every((c) => c.passed),
        checks,
        verifiedAt: new Date().toISOString(),
        durationMs: Date.now() - started,
      },
      generatedAt: new Date().toISOString(),
      baselineRef: baseline,
      files,
      commands: [`git checkout ${baseline} -- ${files.map(quoteArg).join(' ')}`],
    };
  }
}
