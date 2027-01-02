// Records for review, digest, triage, notify, check, design, profile and test.
import { TEST_GEN_FRAMEWORK_HELP } from '../test-gen.js';
import { gatedLoad, record, type Fn } from './plan.js';
import type { ExplainOptions } from '../explain.js';
import type { CommandRecord, GroupSpec, OptionSpec } from './types.js';

const DIR: OptionSpec = { flags: '--dir <dir>', help: 'Project directory' };
const JSON_OPT: OptionSpec = { flags: '--json', help: 'Output findings as JSON' };
const DRY_RUN: OptionSpec = { flags: '--dry-run', help: 'Show what would be generated without writing files' };

export const REVIEW_GROUPS: GroupSpec[] = [
  { name: 'check', description: 'Checks on project files' },
  { name: 'design', description: 'Design profile tools' },
  { name: 'contract', description: 'Compare the code with the API and UI contracts' },
  { name: 'card', description: 'Decision cards for the owner' },
  { name: 'digest', description: 'What agent reviews decided, with undo' },
  { name: 'test', description: 'Generate contract and database integrity tests from .ai/ contracts' },
  {
    name: 'notify',
    description: 'Human notifications (webhook or command) for decisions and circuit-breaker trips',
  },
];

const reviewMod = () => import('../review.js');

export const PROFILE_RECORDS: CommandRecord[] = [
  record({
    id: 'profile', path: ['profile'], usage: 'profile [profile] [targetDir]',
    description: 'Show the adaptive ceremony profile; only the owner can switch it (prototype, solo, enterprise)',
    options: [{ flags: '--json', help: 'Output profile configuration as JSON' }],
    load: async () => (await import('../profile.js')).runProfileCommand as Fn,
  }),
];

export const CHECK_RECORDS: CommandRecord[] = [
  record({
    id: 'check.docs', path: ['check', 'docs'], usage: 'docs <files...>',
    description: 'Check backticked paths, placeholders, settings and nativ flags in markdown files',
    options: [JSON_OPT],
    load: async () => (await import('../check.js')).runCheckDocs as Fn,
  }),
  record({
    id: 'check.instructions', path: ['check', 'instructions'], usage: 'instructions [targetDir]',
    description: 'Find other tools\' rule files (Cursor, Copilot, Windsurf, Cline, ...) that contradict or copy AGENTS.md',
    options: [
      { flags: '--exit-code', help: 'Exit with code 1 when a rule file contradicts or drifts from AGENTS.md (for CI)' },
      JSON_OPT,
    ],
    load: async () => (await import('../check.js')).runCheckInstructions as Fn,
  }),
  record({
    id: 'check.quick', path: ['check', 'quick'], usage: 'quick [targetDir]',
    description: 'Run the per-file pack checks on changed files; never completes a task',
    options: [
      { flags: '--files <list>', help: 'Comma-separated files (default: git changed files)' },
      JSON_OPT,
    ],
    load: async () => {
      const { runCheckQuick } = await import('../checks.js');
      return (dir, o) => runCheckQuick(dir as string, o as { files?: string; json?: boolean });
    },
  }),
  record({
    id: 'check.rules', path: ['check', 'rules'], usage: 'rules [targetDir]',
    description: "Check the code against this project's own rules",
    options: [
      { flags: '--files <list>', help: 'Comma-separated files, folders or globs' },
      { flags: '--rule <id>', help: 'Check only this rule' },
      JSON_OPT,
      { flags: '--accept', help: 'Accept findings as the baseline (owner only, needs a terminal)' },
      { flags: '--reason <text>', help: 'Record why the owner accepted the findings' },
    ],
    load: async () => (await import('../check-rules.js')).runCheckRules as Fn,
  }),
];

export const DESIGN_RECORDS: CommandRecord[] = [
  record({
    id: 'design.check', path: ['design', 'check'], usage: 'check [paths...]',
    description: 'Scan source files for design-rule violations (default path: src)',
    options: [{ flags: '--profile <id>', help: 'Design profile: nativ, taste-v1 or taste-v2' }, JSON_OPT],
    load: () => gatedLoad('design.check', async () => (await import('../design-check.js')).runDesignCheck as Fn),
  }),
];

export const CONTRACT_RECORDS: CommandRecord[] = [
  record({
    id: 'contract.diff', path: ['contract', 'diff'], usage: 'diff [targetDir]',
    description: 'Find API routes and UI components that drifted from .ai/api_contracts.json and ui_specs.md',
    options: [
      { flags: '--only <part>', help: 'Check only api or ui' },
      { flags: '--files <list>', help: 'Comma-separated files: report drift only in these (skips missing routes)' },
      { flags: '--exit-code', help: 'Exit with code 1 when drift is found (for CI)' },
      JSON_OPT,
    ],
    load: () => gatedLoad('contract.diff', async () => (await import('../contract.js')).runContractDiff as Fn, 0),
  }),
];

export const EVIDENCE_RECORDS: CommandRecord[] = [
  record({
    id: 'evidence', path: ['evidence'], usage: 'evidence <ids...>',
    description: 'Print the PR evidence pack for tasks or milestones: criteria, gate runs, scope, drift, '
      + 'verifier findings and cost (read-only; nativ never pushes)',
    options: [
      { flags: '--base <ref>', help: 'Also compare the branch with this ref and flag files no listed task targets' },
      { flags: '--out <file>', help: 'Write the pack to this file instead of printing it' },
      { flags: '--json', help: 'Output the pack as JSON' },
      DIR,
    ],
    load: async () => {
      const { runEvidence } = await import('../evidence.js');
      return (ids, o) => runEvidence(ids as string[], o as object);
    },
  }),
  record({
    id: 'risk', path: ['risk'], usage: 'risk <ids...>',
    description: 'Rank the files of tasks or milestones by risk, riskiest first, with the reasons '
      + '(contract drift, findings, hooks, scope, sensitive paths, skipped checks)',
    options: [
      { flags: '--base <ref>', help: 'Rank the whole branch diff against this ref and flag files no listed task targets' },
      { flags: '--all', help: 'Also list low-risk files' },
      { flags: '--limit <n>', help: 'Most files to list', parser: (v: string) => Number(v) },
      { flags: '--json', help: 'Output the ranking as JSON' },
      DIR,
    ],
    load: async () => {
      const { runRisk } = await import('../risk.js');
      return (ids, o) => runRisk(ids as string[], o as object);
    },
  }),
];

export const REVIEW_RECORDS: CommandRecord[] = [
  record({
    id: 'card.open', path: ['card', 'open'], usage: 'open',
    description: 'PM only: open a decision card that names a critical item (1 to 9)',
    options: [
      { flags: '--item <n>', help: 'Critical item number, 1 to 9', parser: (v: string) => Number(v) },
      { flags: '--reason <text>', help: 'Why the owner must decide (max 300 characters)' },
      { flags: '--proposal <id>', help: 'Proposal id this card waits on' },
      { flags: '--task <id>', help: 'Task that owns the proposal' },
      DIR,
    ],
    load: async () => {
      const { runCardOpen } = await import('../card.js');
      return (o) => runCardOpen(o as any);
    },
  }),
  record({
    id: 'review', path: ['review'], usage: 'review [ids...]',
    description: 'Run agent reviews of pending proposals (the reviewer decides, not the caller)',
    options: [
      { flags: '--kind <kind>', help: 'lesson, plan_change, style or escalation' },
      { flags: '--max <n>', help: 'Most proposals to review in one run' },
      { flags: '--dry-run', help: 'Show what would be reviewed' },
      { flags: '--json', help: 'Print outcomes as JSON' },
      { flags: '--auto', help: 'The quiet background run a proposal starts: waits a moment and for a running review' },
      DIR,
    ],
    load: () => gatedLoad('review', async () => {
      const { runReview, runReviewAuto } = await reviewMod();
      return (ids, o) => ((o as any).auto
        ? runReviewAuto((o as any).dir)
        : runReview(ids as string[], (o as any).dir, o as object));
    }),
  }),
  record({
    id: 'explain', path: ['explain'], usage: 'explain <kind> <id>',
    description: 'Show the plain explanation of a held request, writing one when none is saved',
    options: [
      { flags: '--again', help: 'Write a simpler explanation from the one shown now' },
      { flags: '--json', help: 'Print the explanation as JSON' },
      DIR,
    ],
    load: async () => {
      const { runExplain } = await import('../explain.js');
      return (kind, id, o) => runExplain(kind as string, id as string, o as ExplainOptions);
    },
  }),
];

export const DIGEST_RECORDS: CommandRecord[] = [
  record({
    id: 'digest.list', path: ['digest', 'list'], usage: 'list', isDefault: true,
    description: 'List digest entries',
    options: [
      { flags: '--unread', help: 'Only unread entries' },
      { flags: '--kind <kind>', help: 'Only this kind' },
      { flags: '--json', help: 'Print as JSON' },
      DIR,
    ],
    load: () => gatedLoad('digest.list', async () => {
      const { runDigestList } = await reviewMod();
      return (o) => runDigestList((o as any).dir, o as object);
    }),
  }),
  record({
    id: 'digest.seen', path: ['digest', 'seen'], usage: 'seen [ids...]',
    description: 'Mark entries as seen (human only)',
    options: [{ flags: '--all', help: 'Mark every entry' }, DIR],
    load: () => gatedLoad('digest.seen', async () => {
      const { runDigestSeen } = await reviewMod();
      return (ids, o) => runDigestSeen(ids as string[], (o as any).dir, o as object);
    }),
  }),
  record({
    id: 'digest.undo', path: ['digest', 'undo'], usage: 'undo <id>',
    description: 'Undo an agent decision (human only)',
    options: [DIR],
    load: async () => {
      const { runDigestUndo } = await reviewMod();
      return (id, o) => runDigestUndo(id as string, (o as any).dir);
    },
  }),
];

export const TEST_RECORDS: CommandRecord[] = [
  record({
    id: 'test.gen', path: ['test', 'gen'], usage: 'gen [targetDir]',
    description: 'Synthesize API contract and DB integrity test suites from .ai/api_contracts.json '
      + 'and .ai/db_schema.json',
    options: [
      {
        flags: '-o, --output <dir>',
        help: 'Output directory, relative to the project (default tests/contract)',
      },
      { flags: '-f, --framework <name>', help: `${TEST_GEN_FRAMEWORK_HELP} (default vitest)` },
      { flags: '-b, --base-url <url>', help: 'Base URL the API suites call (default http://localhost:3000)' },
      DRY_RUN,
      { flags: '--json', help: 'Output the generation result as JSON' },
    ],
    load: () => gatedLoad('test.gen', async () => (await import('../test-gen.js')).runTestGen as Fn, 0),
  }),
  record({
    id: 'test.timings', path: ['test', 'timings'], usage: 'timings [targetDir]',
    description: "Show when and how long the last full test run took and its slowest suites",
    options: [
      { flags: '--top <n>', help: 'How many of the slowest suites to list (default 15)' },
      { flags: '--json', help: 'Output the recorded timings as JSON' },
    ],
    load: async () => (await import('../test-timings.js')).runTestTimings as Fn,
  }),
];

export const TRIAGE_RECORDS: CommandRecord[] = [
  record({
    id: 'triage', path: ['triage'], usage: 'triage [escalationId] [targetDir]',
    description: 'Run the Tier 1 AI Strategist (Claude by default, Gemini optional) on pending '
      + 'escalations: auto-resolve safe contract fixes or present a decision card',
    options: [
      { flags: '-a, --all', help: 'Triage every pending escalation (report only, no prompts)' },
      {
        flags: '--apply',
        help: 'Write sandbox-proven additive patches to the contracts and unblock their tasks',
      },
      {
        flags: '--threshold <policy>',
        help: "Risk threshold: 'safe_contracts_only' (default) or 'all_non_destructive'",
      },
      { flags: '--json', help: 'Output evaluations as JSON (no prompts)' },
    ],
    load: () => gatedLoad('triage', async () => (await import('../triage.js')).runTriage as Fn, 1),
  }),
];

export const NOTIFY_RECORDS: CommandRecord[] = [
  record({
    id: 'notify.test', path: ['notify', 'test'], usage: 'test [targetDir]',
    description: 'Send a sample notification through the configured webhook or command',
    load: async () => (await import('../notify.js')).runNotifyTest as Fn,
  }),
];
