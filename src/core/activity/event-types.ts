// v1 activity event schema; see .ai/design/studio-activity.md#event-schema.
export const EVENT_LOG_VERSION = 1;

export type EventSource = 'hook' | 'runner' | 'cli' | 'queue';

export interface EventLane {
  id: string;
  session?: string;
  agent?: string;
  agentType?: string;
  role?: string;
  helperOf?: string;
  model?: string;
  provider?: string;
  effort?: string;
  runId?: string;
}

export interface EventTaskRef {
  id: string;
  via: 'worktree' | 'env' | 'command';
}

export interface TokenCounts {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
}

export interface ToolData {
  name: string;
  path?: string;
  outside?: true;
  program?: string;
  nativ?: string;
  taskId?: string;
  useId?: string;
  added?: number;
  removed?: number;
  ok: boolean;
  spawn?: { agentType: string; model?: string };
}

export interface AgentData {
  phase: 'start' | 'stop';
  tokens?: TokenCounts;
  models?: string[];
}

export type RunReason =
  | 'timeout'
  | 'idle'
  | 'exit_nonzero'
  | 'verify_failed'
  | 'merge_failed'
  | 'aborted'
  | 'spawn_failed'
  | 'worktree_failed'
  | 'usage_limit'
  | 'host_exit';

export interface RunData {
  runId: string;
  status: string;
  engine: string;
  model?: string;
  exitCode?: number;
  reason?: RunReason;
}

export interface TaskData {
  action: 'start' | 'complete' | 'block' | 'reclaim' | 'escalate' | 'next';
  by?: string;
  escalationType?: string;
  learningsDelivered?: string[];
  /** On `complete`: the files the task changed, read before its start commit is cleared. */
  changes?: TaskChangesFact;
}

/**
 * Bytes of paths kept in the fact, so the whole event stays under the event log's line limit
 * (a longer line would drop `changes` entirely); `more` counts the paths left out.
 */
export const MAX_TASK_CHANGE_BYTES = 1400;

export interface TaskChangesFact {
  scope: 'worktree' | 'main';
  base: string | null;
  files: string[];
  more?: number;
}

export interface VerifyData {
  pass: boolean;
  durationMs: number;
  failedPhase?: string;
  exitCode?: number;
  skipped?: boolean;
  cause?: 'timeout';
  filesHash?: string;
  lines?: number;
  codes?: string[];
  shape?: { issues: number; byKind: Record<string, number> };
}

export interface ViolationData {
  rule: string;
  mode: string;
  tool: string;
  path: string;
  useId?: string;
}

export type FindingKind =
  | 'defect'
  | 'missed-criteria'
  | 'contract'
  | 'test-gap'
  | 'security'
  | 'style';

export const FINDING_OUTCOMES = ['accepted', 'declined'] as const;
export const FINDING_REASON_KINDS = ['settled', 'mistaken', 'fixture-change', 'other'] as const;

export interface FindingData {
  id: string;
  kind: FindingKind;
  severity: 'high' | 'medium' | 'low';
  path?: string;
}

/** Closes the finding with this id; its own kind so finding readers never count it as a finding. */
export interface FindingAnswerData {
  id: string;
  kind: FindingKind;
  severity: 'high' | 'medium' | 'low';
  outcome: (typeof FINDING_OUTCOMES)[number];
  reasonKind: (typeof FINDING_REASON_KINDS)[number];
}

/** The verifier's verdict on a task; no free text. `findings` counts what it filed since the task last completed. */
export interface VerdictData {
  result: 'pass' | 'fail';
  findings: { high: number; medium: number; low: number };
  /** Set when the verdict decides one review criterion rather than the task. */
  criterion?: string;
}

export interface DecisionData {
  action: 'decide' | 'hold' | 'undo';
  kind: string;
  ref: string;
  verdict?: string;
  deciderKind: string;
  deciderRole?: string;
  model?: string;
}

export interface QueueData {
  action: string;
  milestoneId?: string;
  taskId?: string;
  runId?: string;
  state?: string;
  resumeAt?: string;
  verdict?: string;
  findings?: { high: number; medium: number; low: number };
  count?: number;
}

export interface LimitData {
  runId?: string;
  from: 'run' | 'probe' | 'review' | 'check';
  resumeAt?: string;
  parsed: boolean;
}

export interface UsageData {
  runId?: string;
  model: string;
  turns: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
  costUsd?: number;
}

export interface OwnerData {
  messageId: string;
  via: string;
  step: number;
}

export interface AttemptData {
  phase: 'start' | 'finish';
}

export interface WaitData {
  what: 'question' | 'decision';
  phase: 'open' | 'close';
  ref: string;
}

interface EventBase {
  v: typeof EVENT_LOG_VERSION;
  at: string;
  src: EventSource;
  lane: EventLane;
  task?: EventTaskRef;
  /** The agent CLI whose hook recorded the event (claude, codex, ...); hook events only. */
  cli?: string;
}

export type ActivityEvent =
  | (EventBase & { kind: 'tool'; data: ToolData })
  | (EventBase & { kind: 'agent'; data: AgentData })
  | (EventBase & { kind: 'run'; data: RunData })
  | (EventBase & { kind: 'task'; data: TaskData })
  | (EventBase & { kind: 'verify'; data: VerifyData })
  | (EventBase & { kind: 'violation'; data: ViolationData })
  | (EventBase & { kind: 'usage'; data: UsageData })
  | (EventBase & { kind: 'decision'; data: DecisionData })
  | (EventBase & { kind: 'queue'; data: QueueData })
  | (EventBase & { kind: 'limit'; data: LimitData })
  | (EventBase & { kind: 'finding'; data: FindingData })
  | (EventBase & { kind: 'finding-answer'; data: FindingAnswerData })
  | (EventBase & { kind: 'verdict'; data: VerdictData })
  | (EventBase & { kind: 'owner'; data: OwnerData })
  | (EventBase & { kind: 'attempt'; data: AttemptData })
  | (EventBase & { kind: 'wait'; data: WaitData });

export type EventKind = ActivityEvent['kind'];
