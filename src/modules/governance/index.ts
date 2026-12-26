// Public surface of the governance module: re-exports only, no logic.
export * from '../../core/review-digest.js';
export * from '../../core/architect-edits.js';
export * from '../../core/release-classify.js';
export * from '../../core/inbox.js';
export * from '../../core/plan-agreement.js';
export * from '../../core/source-ref.js';
export * from '../../core/approval-types.js';
export * from '../../core/approval-matrix.js';
export * from '../../core/decide-checks.js';
export * from '../../core/drift-budget.js';
export * from '../../core/canaries.js';
export * from '../../core/pm-review.js';
export * from '../../core/lesson-history.js';
export * from '../../core/explain/format.js';
export * from '../../core/explain/store.js';
export * from '../../core/attention.js';
export * from '../../core/delegation.js';
export * from '../../core/evals/judge.js';
export * from '../../core/evals/ratings.js';
export * from '../../core/review/bulk.js';
export * from '../../core/review/hard-rules.js';
export * from '../../core/review/rubric.js';
export * from '../../core/review/undo-plan.js';
export {
  planFile, aiFile, readDoc, editRecords, editPlan, backToProposed, childOf, contractDrift, undoDigestEntry,
  registerUndoer, type StyleUndoer, type ContractUndoer,
} from '../../core/review/undo.js';
export * from '../../governor/store.js';
export * as escalationStore from './escalation-store.js';
export * from '../../governor/types.js';
export { recordGateResult, humanOnlyRelease, resetAttempts, MAX_GATE_ATTEMPTS } from '../../core/attempts.js';
export {
  checkPlanChange, isRefusal, proposePlanChange, editPlanDirect, ownerHeld, decidePlanChange,
  loadPlanChanges, listPlanChanges, changeContent, PLAN_CHANGE_STATUSES,
  type EditPlanInput, type DecideOptions, type PlanChangeDecision, type PlanChange,
  type PlanChangeRefusal, type PlanChangeStatus,
} from '../../core/plan-changes.js';
