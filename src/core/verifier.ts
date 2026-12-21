/**
 * Re-exports the modular verifier engine components.
 */
export * from './verifier/types.js';
export { executeVerification } from './verifier/executor.js';
export { loadVerifyPhases, runVerifyPhases } from './verifier/phases.js';
export {
  loadMasterPlan,
  runTaskVerification,
  verifyTask,
  verifyBatch,
} from './verifier/task-verifier.js';
export {
  applyStaticChecks, staticCheckText,
} from './verifier/static-checks.js';
