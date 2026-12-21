import type { CodeShapeReport } from '../code-shape.js';
import type { DriftIssue, RuleFinding } from '../../modules/guards/index.js';
import type { AcceptanceReport } from '../acceptance/run.js';
import type { ProofAttempt } from '../acceptance/proof-store.js';

export interface VerificationResult {
  success: boolean;
  exitCode: number;
  command: string;
  stdout: string;
  stderr: string;
  durationMs: number;
  error?: string;
  /** Why a failed run stopped without a normal exit: a timeout or a program that would not start. */
  cause?: 'timeout' | 'spawn';
  skipped?: boolean;
  codeShape?: CodeShapeReport;
  /** API and UI contract drift in the task's target files, when any was found. */
  contractDrift?: { blocking: DriftIssue[]; warnings: DriftIssue[] };
  /** Every finding of the shipped checks, blocking first, each with its rule id, reason and fix. */
  ruleFindings?: RuleFinding[];
  /** What each acceptance criterion's check proved, when the task has a map and the mode is not off. */
  acceptance?: AcceptanceReport;
  /** The one-line note for a task with criteria and no map. */
  acceptanceNote?: string;
  /** Results of the configured `verifyPhases`, when any ran. */
  phases?: PhaseResult[];
  /** Which isolation actually ran the check. */
  isolation?: 'none' | 'clean';
  /** Notes the reader should see, such as a fallback or a pass that holds only locally. */
  warnings?: string[];
}

/** Who asked for the check; set, it makes the gate record the acceptance attempt. */
export interface AcceptanceRunOptions {
  acceptanceSource?: ProofAttempt['source'];
  /** Reused for every check with `seed: true`. */
  seed?: number;
}

export interface PhaseResult {
  name: string;
  command: string;
  success: boolean;
  durationMs: number;
}

export interface TaskVerificationResult {
  taskId: string;
  title: string;
  milestoneId: string;
  milestoneName: string;
  status: string;
  result: VerificationResult;
}

export interface BatchVerificationResult {
  projectName: string;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  durationMs: number;
  tasks: TaskVerificationResult[];
}

export interface VerifyPhase {
  name: string;
  run: string;
}

/** Configured phases, or an error when the config exists but cannot be trusted to say what they are. */
export interface VerifyPhasesConfig {
  phases: VerifyPhase[];
  error?: string;
}

/** Outcome of running the configured phases once; shared by every task in a batch. */
export interface PhasesOutcome {
  reports: PhaseResult[];
  failure?: VerificationResult;
}
