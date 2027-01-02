// Public surface of the gate module: re-exports only, no logic.
export * from '../../core/verifier.js';
export * from '../../core/verifier/clean-tree.js';
export * from '../../core/verifier/refactor-check.js';
export * from '../../core/verifier/encoding-check.js';
export * from '../../core/verifier/executor.js';
export * from '../../core/verifier/isolation.js';
export * from '../../core/verifier/output-digest.js';
export * from '../../core/verifier/phases.js';
export * from '../../core/verifier/portability-lint.js';
export * from '../../core/verifier/skip-policy.js';
export * from '../../core/verifier/static-checks.js';
export * from '../../core/verifier/task-verifier.js';
export * from '../../core/verifier/test-compare.js';
export * from '../../core/verifier/test-runner-config.js';
export * from '../../core/verifier/test-review.js';
export * from '../../core/verifier/test-review-store.js';
export * from '../../core/verifier/test-review-text.js';
export * from '../../core/verifier/test-run-count.js';
export * from '../../core/verifier/types.js';
export * from '../../core/verifier/verify-env.js';
export * from '../../core/checks/docs-check.js';
export * from '../../core/checks/instruction-drift.js';
export * from '../../core/acceptance/reports.js';
export * from '../../core/acceptance/evaluate.js';
export * from '../../core/acceptance/fingerprint.js';
export * from '../../core/acceptance/journey-artifacts.js';
export * from '../../core/acceptance/journey-driver.js';
export * from '../../core/acceptance/journey-run.js';
export * from '../../core/acceptance/run.js';
export * from '../../core/acceptance/proof-store.js';
export * from '../../core/acceptance/proof-view.js';
export * from '../../core/acceptance/text.js';
export * from '../../core/packs/pack-schema.js';
export * from '../../core/packs/check-quick.js';
export * from '../../core/packs/pack-loader.js';
export * from '../../core/packs/pack-detect.js';
export * from '../../core/packs/pack-proof.js';
export * from '../../core/human-gate.js';
export * from '../../core/jobs/job-store.js';
export * from '../../core/jobs/job-lock.js';
export * from '../../core/jobs/job-submit.js';
export * from '../../core/jobs/job-worker.js';
export * from '../../core/jobs/job-detach.js';
export * from '../../core/jobs/merge-records.js';
export * from '../../core/verify-timeout.js';
export * from '../../core/test-timings.js';
export * from '../../governor/circuit-breaker.js';
export * from '../../governor/test-integrity.js';
export {
  pruneWithRollup, withArchivedAsDone, archivedTaskIds, archiveMilestones, restoreMilestone,
  ArchiveRefusal, scoreTasksOf, updateArchivedTasks,
  DEFAULT_SUITE_TIMEOUT_MS, type ArchiveRequest, type ArchiveResult, type RestoreResult,
} from '../../core/milestone-archive.js';
