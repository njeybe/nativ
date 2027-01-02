// Catalogue of every state file and folder by logical name, with its kind.
export type StateKind = 'contract' | 'plan' | 'record' | 'settings' | 'secret';
export type StateRoot = 'state' | 'settings';

export interface StateEntry {
  kind: StateKind;
  root: StateRoot;
  rel: string;
  isDir?: boolean;
}

const state = (kind: StateKind, rel: string, isDir = false): StateEntry => ({
  kind,
  root: 'state',
  rel,
  isDir,
});
const settings = (kind: StateKind, rel: string, isDir = false): StateEntry => ({
  kind,
  root: 'settings',
  rel,
  isDir,
});

export const STATE_NAMES = {
  plan: state('plan', 'master_plan.json'),
  dbSchema: state('contract', 'db_schema.json'),
  apiContracts: state('contract', 'api_contracts.json'),
  moduleMap: state('contract', 'module_map.json'),
  uiSpecs: state('contract', 'ui_specs.md'),
  context: state('record', 'context.md'),
  codebaseMap: state('record', 'codebase_map.md'),
  codeStyle: state('record', 'code_style.json'),
  learnings: state('record', 'learnings.json'),
  escalations: state('record', 'escalation.json'),
  explanations: state('record', 'explanations.json'),
  ledger: state('record', '.governor_ledger.json'),
  answers: state('record', 'answers.json'),
  lessonCandidates: state('record', 'lesson_candidates.json'),
  checkProofs: state('record', 'check_proofs.json'),
  skillMap: state('record', 'skill_map.json'),
  grants: settings('record', 'grants', true),
  migration: state('record', 'migration.json'),
  planAgreement: state('record', 'plan_agreement.json'),
  judgements: state('record', 'judgements.json'),
  ratings: state('record', 'ratings.json'),
  telemetry: state('record', 'telemetry.json'),
  auditLog: state('record', 'audit_log.jsonl'),
  reviewDigest: state('record', 'review_digest.json'),
  reviewBulk: state('record', 'review_bulk.json'),
  planChanges: state('record', 'plan_changes.json'),
  ownerShadow: state('record', 'owner_shadow.jsonl'),
  benchmarkReport: state('record', 'benchmark_report.json'),
  archiveDir: state('record', 'archive', true),
  designDir: state('contract', 'design', true),
  subagentsDir: state('contract', 'subagents', true),
  config: settings('settings', 'config.json'),
  rulesBaseline: settings('settings', 'rules-baseline.json'),
  baselineHistory: settings('record', 'baseline-history.jsonl'),
  unlocks: settings('record', 'unlocks.json'),
  eventsDir: settings('record', 'events', true),
  eventsPruneStamp: settings('record', 'events-prune.stamp'),
  inboxDir: settings('record', 'inbox', true),
  runsDir: settings('record', 'runs', true),
  jobsDir: settings('record', 'jobs', true),
  merges: settings('record', 'merges.json'),
  testReviews: settings('record', 'test-reviews.json'),
  logsDir: settings('record', 'logs', true),
  proofs: settings('record', 'proofs', true),
  proofArtifacts: settings('record', 'proof-artifacts', true),
  testTimings: settings('record', 'test-timings.json'),
  queue: settings('record', 'queue.json'),
  scorecard: settings('record', 'scorecard.json'),
  providerState: settings('record', 'provider-state.json'),
  modelsCache: settings('record', 'models-cache.json'),
  stop: settings('record', 'stop.json'),
  stopNudges: settings('record', 'stop-nudges.json'),
  conversations: settings('record', 'conversations.json'),
  claims: settings('record', 'claims.json'),
  notifyState: settings('record', 'notify-state.json'),
  modelPrices: settings('settings', 'model-prices.json'),
  scorecardLock: settings('record', 'scorecard.lock'),
  reviewLock: settings('record', 'review.lock'),
  queueLock: settings('record', 'queue.lock'),
  queueLog: settings('record', 'queue.log'),
  transcriptsDir: settings('record', 'runs/transcripts', true),
  tasteDir: state('contract', 'design/taste', true),
  prodAudit: settings('record', 'prod_audit.log'),
  attention: settings('record', 'attention.json'),
  delegation: settings('record', 'delegation.json'),
  canaries: settings('record', 'canaries.json'),
  cards: state('record', 'cards.json'),
  localSettings: settings('secret', '*.local.json'),
} as const satisfies Record<string, StateEntry>;

export type StateName = keyof typeof STATE_NAMES;

// Files and folders that only ever grow; a copy of them may lag the live file.
export const APPEND_ONLY: readonly StateName[] = [
  'eventsDir', 'runsDir', 'transcriptsDir', 'jobsDir', 'logsDir',
  'queueLog', 'auditLog', 'prodAudit',
];

// Folder names of the legacy layout, kept here so no other file spells them out.
export const LEGACY_DIRS = { state: '.ai', settings: '.nativ', worktrees: '.worktrees' } as const;

// Project-relative legacy path of a catalogue entry, with forward slashes (e.g. '.nativ/logs').
export function legacyRelPath(name: StateName): string {
  const entry: StateEntry = STATE_NAMES[name];
  return `${LEGACY_DIRS[entry.root]}/${entry.rel}`;
}
