// Records for the core commands (init, setup, status, ...).
import { InvalidArgumentError } from 'commander';
import { assignableRoles, MCP_TOOLS, ROLE_TABLE } from '../../modules/state/index.js';
import { registerUndoer } from '../../modules/governance/index.js';
import { updateArchivedTasks } from '../../modules/gate/index.js';
import { gatedLoad, record, type Fn } from './plan.js';
import type { CommandRecord, GroupSpec, OptionSpec } from './types.js';

type Opts = Record<string, any>;

// Release classify undo writes archives through their owner, registered here.
registerUndoer('archive', updateArchivedTasks);

function parseGitVisibility(value: string): 'hidden' | 'shared' {
  if (value !== 'hidden' && value !== 'shared') {
    throw new InvalidArgumentError('Use hidden or shared.');
  }
  return value;
}

function collectCli(value: string, previous: unknown): string[] {
  // Claude Code hooks are always installed, so --cli claude adds nothing.
  if (value === 'claude') return previous as string[];
  return [...(previous as string[]), value];
}

const FORCE: OptionSpec = { flags: '-f, --force', help: 'Overwrite existing specification and directive files' };
const GIT_VIS: OptionSpec = {
  flags: '--git-visibility <mode>', parser: parseGitVisibility as OptionSpec['parser'],
  help: 'Git visibility of generated files: hidden (default) or shared',
};
const CLI_NAMES: OptionSpec = {
  flags: '--cli <name>', parser: collectCli, default: [],
  help: 'Also install hooks for this CLI (gemini, codex, antigravity, cursor or opencode); repeatable',
};
const PROJECT_FILES: OptionSpec = {
  flags: '--project-files',
  help: 'Also write the Claude project files (.mcp.json, hooks, agents, CLAUDE.md) the plugin delivers',
};
const JSON_RESULT: OptionSpec = { flags: '--json', help: 'Output the result as JSON' };

export const CORE_GROUPS: GroupSpec[] = [
  { name: 'hook', description: 'Claude Code hook entry points for role enforcement' },
  { name: 'checks', description: 'Suggest verification checks from detected check packs' },
  { name: 'settings', description: 'Owner only: change project settings' },
  { name: 'delegate', description: 'Owner only: let the PM decide for a limited time' },
  { name: 'eval', description: 'Human ratings that check how far the judge can be trusted' },
  { name: 'skills', description: 'Skills found for this project and which files they match' },
  { name: 'job', description: 'Background check jobs: run, status, wait and list' },
  { name: 'dev', description: 'Contributors: link this clone into the nativ command and plugin' },
  { name: 'release', description: 'Plan the next version and changelog from completed tasks' },
];

const SKILLS_FILES: OptionSpec = { flags: '--files <globs>', help: 'Comma-separated file globs', required: true };
const SKILLS_ROLE: OptionSpec = { flags: '--role <role>', help: 'Only tasks of this role' };
const planEditRoles = () => ROLE_TABLE.filter((r) => r.verbs.includes('plan edit')).map((r) => r.id);

const hasBinary = async () => (await import('../../core/setup/types.js')).defaultHasBinary;

export const CORE_FIRST_RECORDS: CommandRecord[] = [
  record({
    id: 'init', path: ['init'], usage: 'init [targetDir]',
    description: 'Scaffold the workflow (.ai/, AGENTS.md, directives) and the Claude Code '
      + 'configuration in the target directory',
    options: [
      FORCE,
      { flags: '--design <profile>', help: 'Design profile: nativ, taste-v1 or taste-v2' },
      GIT_VIS,
      CLI_NAMES,
      PROJECT_FILES,
      { flags: '--lite', help: 'Core only: empty plan, no contracts or guides (add with nativ parts on)' },
      { flags: '--new-id', help: 'Give this project a fresh id instead of reusing a copied one' },
      { flags: '--adopt', help: 'Adopt the state of a copied project (needs --confirm <id>)' },
      { flags: '--confirm <id>', help: 'Typed project id that confirms --adopt' },
      { flags: '--legacy-state', help: 'Keep state inside the project in .ai/ (old layout)' },
    ],
    load: async () => {
      const { runInit } = await import('../init.js');
      const detectBinary = await hasBinary();
      return (dir, o) => runInit(dir as string, { ...(o as Opts), detectBinary });
    },
  }),
  record({
    id: 'setup', path: ['setup'], usage: 'setup [targetDir]',
    description: 'Write the Claude Code configuration (.mcp.json, .claude/settings.json, agents, '
      + 'AGENTS.md), merging without overwriting your own settings',
    options: [
      {
        flags: '--command <cli>',
        help: 'How Claude Code should start nativ, e.g. "npx -y @njeybe/nativ" '
          + '(default: nativ when installed globally)',
      },
      { flags: '--enforcement <mode>', help: 'Role enforcement mode: block (default), warn' },
      { flags: '--dry-run', help: 'Show what would change without writing anything' },
      GIT_VIS,
      { flags: '-f, --force', help: 'Also overwrite agent and directive files that were edited by hand' },
      PROJECT_FILES,
      JSON_RESULT,
    ],
    load: async () => {
      const { runSetup } = await import('../setup.js');
      return (dir, o) => runSetup(dir as string, {
        command: (o as Opts).command,
        enforcement: (o as Opts).enforcement,
        dryRun: (o as Opts).dryRun,
        force: (o as Opts).force,
        gitVisibility: (o as Opts).gitVisibility,
        projectFiles: (o as Opts).projectFiles,
        json: (o as Opts).json,
      });
    },
  }),
  record({
    id: 'doctor', path: ['doctor'], usage: 'doctor [targetDir]',
    description: 'Check the Claude Code integration for drift (MCP server, hooks, permissions, agents, '
      + 'providers) and repair it with --fix',
    options: [
      { flags: '--fix', help: 'Repair missing or out-of-date files (runs setup)' },
      { flags: '--command <cli>', help: 'How Claude Code should start nativ (see setup)' },
      {
        flags: '--no-deep',
        help: 'Skip asking Claude Code itself (`claude mcp list`, a few seconds) '
          + 'whether the MCP server connects',
      },
      { flags: '--json', help: 'Output the report as JSON' },
    ],
    load: async () => {
      const { runDoctor } = await import('../doctor.js');
      return (dir, o) => runDoctor(dir as string, {
        fix: (o as Opts).fix,
        command: (o as Opts).command,
        json: (o as Opts).json,
        deep: (o as Opts).deep !== false,
      });
    },
  }),
  record({
    id: 'checks.try', path: ['checks', 'try'], usage: 'try <spec> [targetDir]',
    description: 'Run one suggested check (<pack>:<check>) in a clean copy and record the proof',
    options: [
      { flags: '--files <list>', help: 'Comma-separated files the task touches (fills {testFile})' },
    ],
    load: async () => {
      const { runChecksTry } = await import('../checks.js');
      return (spec, dir, o) => runChecksTry(spec as string, dir as string, {
        files: (o as Opts).files,
      });
    },
  }),
  record({
    id: 'checks.suggest', path: ['checks', 'suggest'], usage: 'suggest [targetDir]',
    description: 'List the checks suggested by the check packs that match this project',
    options: [
      { flags: '--files <list>', help: 'Comma-separated files the task touches (fills {testFile})' },
      { flags: '--json', help: 'Output suggestions as JSON' },
    ],
    load: async () => {
      const { runChecksSuggest } = await import('../checks.js');
      return (dir, o) => runChecksSuggest(dir as string, {
        files: (o as Opts).files,
        json: (o as Opts).json,
      });
    },
  }),
  record({
    id: 'models', path: ['models'], usage: 'models [targetDir]',
    description: 'Show provider access, available models and the model for each role',
    options: [
      { flags: '--refresh', help: 'Ask the providers again instead of using the cache' },
      JSON_RESULT,
      { flags: '--disconnect <provider>', help: 'Remove the saved API key for a provider' },
    ],
    load: async () => {
      const { runModels, runModelsDisconnect } = await import('../models.js');
      return async (dir, o) => {
        if ((o as Opts).disconnect) return runModelsDisconnect((o as Opts).disconnect, dir as string);
        return runModels(dir as string, { refresh: (o as Opts).refresh, json: (o as Opts).json });
      };
    },
  }),
  record({
    id: 'models.suggest', path: ['models', 'suggest'], usage: 'suggest [targetDir]',
    description: 'Advise the cheapest model that passes first try per role and task kind',
    options: [
      { flags: '--role <role>', help: 'Only this role' },
      { flags: '--kind <kind>', help: 'Only this task kind' },
      JSON_RESULT,
    ],
    load: async () => {
      const { runModelsSuggest } = await import('../models.js');
      return (dir, o) => runModelsSuggest(dir as string, {
        role: (o as Opts).role, kind: (o as Opts).kind, json: (o as Opts).json,
      });
    },
  }),
  record({
    id: 'models.set', path: ['models', 'set'], usage: 'set <role> [targetDir]',
    description: 'Owner only: set the provider, model or effort of a role, or apply the suggested model',
    options: [
      { flags: '--provider <id>', help: 'Provider id' },
      { flags: '--model <id>', help: 'Model id, or null for the provider default' },
      { flags: '--effort <level>', help: 'low, medium, high or max' },
      { flags: '--suggested', help: 'Use the model nativ models suggest picks for this role' },
      JSON_RESULT,
    ],
    load: async () => {
      const { runModelsSet } = await import('../models.js');
      return (role, dir, o) => runModelsSet(role as string, dir as string, o as Opts);
    },
  }),
  record({
    id: 'settings.set', path: ['settings', 'set'], usage: 'set <key> <value> [targetDir]',
    description: 'Owner only: change a setting (roles.<role>.provider|model|effort, checks.project, '
      + 'routing.allowStrongerModel, routing.auto)',
    options: [JSON_RESULT],
    load: async () => {
      const { runSettingsSet } = await import('../settings.js');
      return (key, value, dir, o) => runSettingsSet(
        key as string, value as string, dir as string, o as Opts,
      );
    },
  }),
  record({
    id: 'delegate.grant', path: ['delegate', 'grant'], usage: 'grant [targetDir]',
    description: 'Owner only: let the PM decide on your behalf until a time (max 14 days)',
    options: [
      { flags: '--until <time>', help: 'End time as a duration (90m, 24h, 3d) or a date; default 24 hours from now' },
      { flags: '--scope <list>', help: 'Comma list of plan-change, lesson, release-blocked-task' },
      { flags: '-y, --yes', help: 'Skip the confirmation question' },
      JSON_RESULT,
    ],
    load: async () => (await import('../delegate.js')).runDelegateGrant as Fn,
  }),
  record({
    id: 'delegate.revoke', path: ['delegate', 'revoke'], usage: 'revoke [targetDir]',
    description: 'Owner only: end the delegation now',
    options: [{ flags: '-y, --yes', help: 'Skip the confirmation question' }],
    load: async () => (await import('../delegate.js')).runDelegateRevoke as Fn,
  }),
  record({
    id: 'delegate.status', path: ['delegate', 'status'], usage: 'status [targetDir]',
    description: 'Show whether a delegation is active and until when',
    options: [JSON_RESULT],
    load: async () => (await import('../delegate.js')).runDelegateStatus as Fn,
  }),
  record({
    id: 'update', path: ['update'], usage: 'update [targetDir]',
    description: 'Refresh directives, role guides and the Claude Code configuration to the latest '
      + 'templates. Files you edited are kept; contracts and the plan are never touched',
    options: [
      { flags: '-f, --force', help: 'Also replace directive and role-guide files that were edited by hand' },
      GIT_VIS,
      CLI_NAMES,
    ],
    load: async () => {
      const { runUpdate } = await import('../update.js');
      const detectBinary = await hasBinary();
      return (dir, o) => runUpdate(dir as string, {
        force: (o as Opts).force,
        gitVisibility: (o as Opts).gitVisibility,
        cli: (o as Opts).cli,
        detectBinary,
      });
    },
  }),
  record({
    id: 'status', path: ['status'], usage: 'status [targetDir]',
    description: 'Inspect current execution progress and telemetry from .ai/master_plan.json',
    options: [
      { flags: '-t, --telemetry', help: 'Display token usage, duration, and cost estimation telemetry' },
      { flags: '--json', help: 'Output project status and telemetry as JSON (compact)' },
      { flags: '--full', help: 'With --json, include every milestone task and per-task telemetry' },
    ],
    load: async () => (await import('../status.js')).runStatus as Fn,
  }),
  record({
    id: 'job.run', path: ['job', 'run'], usage: 'run <id>',
    description: 'Internal: run one queued check job (started by nativ itself)',
    load: async () => (await import('../job.js')).runJobRun as Fn,
  }),
  record({
    id: 'job.status', path: ['job', 'status'], usage: 'status <id>',
    description: 'Show a job: status, commit, task, age and the last log lines',
    options: [JSON_RESULT],
    load: async () => (await import('../job.js')).runJobStatus as Fn,
  }),
  record({
    id: 'job.wait', path: ['job', 'wait'], usage: 'wait <id>',
    description: 'Wait for a job to finish (exit 0 passed, 1 failed or lost, 2 still running)',
    options: [{ flags: '--timeout <seconds>', help: 'Stop waiting after this many seconds' }, JSON_RESULT],
    load: async () => (await import('../job.js')).runJobWait as Fn,
  }),
  record({
    id: 'job.list', path: ['job', 'list'], usage: 'list',
    description: 'List jobs, newest first',
    options: [JSON_RESULT],
    load: async () => (await import('../job.js')).runJobList as Fn,
  }),
  record({
    id: 'release.plan', path: ['release', 'plan'], usage: 'plan [targetDir]',
    description: 'Show the next version and a changelog draft from tasks completed since the last tag',
    options: [JSON_RESULT],
    load: async () => (await import('../release.js')).runReleasePlan as Fn,
  }),
  record({
    id: 'release.prepare', path: ['release', 'prepare'], usage: 'prepare [targetDir]',
    description: 'PM only: branch, bump the version files and changelog, make one commit (no tag, no push)',
    load: async () => (await import('../release.js')).runReleasePrepare as Fn,
  }),
  record({
    id: 'release.publish', path: ['release', 'publish'], usage: 'publish [targetDir]',
    description: 'Human only: after a typed yes, tag the release and push the tag (CI publishes)',
    load: async () => (await import('../release.js')).runReleasePublish as Fn,
  }),
  record({
    id: 'release.classify', path: ['release', 'classify'], usage: 'classify <taskIds...>',
    description: 'Set the change kind on completed tasks, live or archived, for the release plan',
    options: [
      { flags: '--change <kind>', help: 'breaking, feature, fix or internal', required: true },
      JSON_RESULT,
    ],
    roles: planEditRoles(),
    load: async () => {
      const { runReleaseClassify } = await import('../../modules/governance/index.js');
      return ((ids: string[], options: any) =>
        runReleaseClassify(updateArchivedTasks, ids, options)) as Fn;
    },
  }),
  record({
    id: 'skills.list', path: ['skills', 'list'], usage: 'list [targetDir]',
    description: 'List the skills found for this project and the skill map',
    options: [JSON_RESULT],
    load: async () => (await import('../skills.js')).runSkillsList as Fn,
  }),
  record({
    id: 'skills.map', path: ['skills', 'map'], usage: 'map <skill> [targetDir]',
    description: 'Map a skill to file globs so matching tasks get it',
    options: [SKILLS_FILES, SKILLS_ROLE],
    roles: planEditRoles(),
    load: async () => (await import('../skills.js')).runSkillsMap as Fn,
  }),
  record({
    id: 'skills.unmap', path: ['skills', 'unmap'], usage: 'unmap <skill> [targetDir]',
    description: 'Remove every skill map rule of a skill',
    roles: planEditRoles(),
    load: async () => (await import('../skills.js')).runSkillsUnmap as Fn,
  }),
  record({
    id: 'parts', path: ['parts'], usage: 'parts [action] [part] [targetDir]',
    description: 'List, turn on or turn off the optional parts (db, queue, studio, ...)',
    options: [{ flags: '--json', help: 'Output the parts as JSON' }],
    load: async () => (await import('../registry.js')).runParts as Fn,
  }),
  record({
    id: 'where', path: ['where'], usage: 'where [targetDir]',
    description: 'Show where the project state lives, its size and mode',
    options: [{ flags: '--json', help: 'Output the location as JSON' }],
    load: async () => (await import('../state.js')).runWhere as Fn,
  }),
  record({
    id: 'migrate', path: ['migrate'], usage: 'migrate [targetDir]',
    description: 'Move project state outside the project in safe steps (dry-run, copy, verify, remove-old)',
    options: [
      { flags: '--dry-run', help: 'List the files, sizes, target and anything that blocks' },
      { flags: '--copy', help: 'Copy the state with a SHA-256 manifest (nothing is deleted)' },
      { flags: '--verify', help: 'Re-hash both sides and mark the copy verified' },
      {
        flags: '--remove-old',
        help: 'Move the old folders to the trash after re-verifying (human only, interactive)',
      },
      { flags: '--auto', help: 'Dry-run, copy and verify in one step; removal stays with you' },
      { flags: '--json', help: 'Output as JSON' },
    ],
    load: async () => (await import('../migrate.js')).runMigrate as Fn,
  }),
  record({
    id: 'forget', path: ['forget'], usage: 'forget [targetDir]',
    description: 'Remove the state kept outside the project (human only, interactive)',
    load: async () => (await import('../state.js')).runForget as Fn,
  }),
  record({
    id: 'unsetup', path: ['unsetup'], usage: 'unsetup [targetDir]',
    description: 'Remove the project files nativ wrote, after a typed yes (human only, interactive)',
    load: async () => (await import('../unsetup.js')).runUnsetup as Fn,
  }),
  record({
    id: 'watch', path: ['watch'], usage: 'watch [targetDir]',
    description: 'Watch agent activity live: lanes, status and recent events',
    options: [
      { flags: '--plain', help: 'Print one line per new event (default when not a terminal)' },
      { flags: '--json', help: 'Print each new event as stored, one per line' },
      { flags: '--task <id>', help: "Only this task's lanes and events" },
      { flags: '--window <minutes>', help: 'Lane window in minutes, 1 to 1440', default: '30' },
    ],
    load: async () => (await import('../watch.js')).runWatch as Fn,
  }),
  record({
    id: 'validate', path: ['validate'], usage: 'validate [targetDir]',
    description: 'Verify integrity of all .ai contracts, schemas, and agent profiles',
    options: [
      { flags: '--strict', help: 'Also run the plan check on every open task and exit 1 on a finding' },
    ],
    load: async () => (await import('../validate.js')).runValidate as Fn,
  }),
  record({
    id: 'tasks', path: ['tasks'], usage: 'tasks [targetDir]',
    description: 'List all project tasks with optional filters (--available, --status, --milestone, --json)',
    options: [
      { flags: '-a, --available', help: 'Show only available unblocked tasks ready for execution' },
      { flags: '-s, --status <status>', help: 'Filter tasks by status (pending, in_progress, completed, blocked)' },
      { flags: '-m, --milestone <id>', help: 'Filter tasks by milestone ID or name' },
      { flags: '--fast-path', help: 'Show only fast-path tasks' },
      { flags: '--json', help: 'Output filtered tasks as JSON (a summary per task)' },
      { flags: '--full', help: 'With --json, include every task field' },
    ],
    load: async () => {
      const { runTaskList } = await import('../task.js');
      return (dir, o) => runTaskList(dir as string, { ...(o as Opts), brief: !(o as Opts).full });
    },
  }),
  record({
    id: 'verify', path: ['verify'], usage: 'verify [taskId] [targetDir]',
    description: 'Execute task verification commands to prevent regressions and validate build health',
    options: [
      { flags: '-a, --all', help: 'Run verification commands for all completed tasks in the project' },
      { flags: '-m, --milestone <id>', help: 'Run verification commands for all tasks in a specific milestone' },
      { flags: '--json', help: 'Output verification telemetry as JSON' },
      {
        flags: '--timeout <ms>', parser: (v: string) => parseInt(v),
        help: 'Execution timeout in milliseconds per command (default 120000)',
      },
      { flags: '--isolation <mode>', help: 'Run checks in place (none) or in a clean copy (clean)' },
      { flags: '--clean', help: 'Short for --isolation clean' },
      {
        flags: '--seed <n>', parser: (v: string) => parseInt(v),
        help: 'Reuse this seed for every acceptance check with seed: true',
      },
    ],
    load: async () => (await import('../verify.js')).runVerify as Fn,
  }),
  record({
    id: 'bench', path: ['bench'], usage: 'bench [targetDir]',
    description: 'Run synthetic evaluation benchmarks across concurrency, invariants, verifications, '
      + 'and telemetry',
    options: [
      {
        flags: '-s, --scenario <scenario>', default: 'all',
        help: 'Target scenario to benchmark (concurrency, governor, verification, telemetry, e2e, all)',
      },
      {
        flags: '-c, --concurrency <number>', parser: (v: string) => parseInt(v),
        help: 'Number of simulated concurrent agent workers',
      },
      { flags: '-o, --output <file>', help: 'Path to write the JSON benchmark report' },
      { flags: '--json', help: 'Output raw benchmark metrics as JSON' },
    ],
    load: async () => (await import('../bench.js')).runBench as Fn,
  }),
];

export const CORE_MID_RECORDS: CommandRecord[] = [
  record({
    id: 'scorecard', path: ['scorecard'], usage: 'scorecard [targetDir]',
    description: 'First try, scope, cost and quality per role and model',
    options: [
      { flags: '--by <by>', help: 'role, model, effort or both (default both)' },
      { flags: '--milestone <id>', help: 'Only this milestone' },
      { flags: '--since <date>', help: 'Only events from this day (YYYY-MM-DD)' },
      { flags: '--task <id>', help: 'One task with every attempt' },
      { flags: '--pm', help: 'PM approval rate, flags and score' },
      { flags: '--json', help: 'Output as JSON' },
    ],
    load: async () => (await import('../scorecard.js')).runScorecard as Fn,
  }),
  record({
    id: 'eval.rate', path: ['eval', 'rate'], usage: 'rate <taskId> <score> [targetDir]',
    description: 'Human only: rate a finished task 1 to 5 to calibrate the judge',
    options: [{ flags: '--note <text>', help: 'Why this rating' }],
    load: async () => (await import('../eval.js')).runEvalRate as Fn,
  }),
  record({
    id: 'eval.judge', path: ['eval', 'judge'], usage: 'judge [targetDir]',
    description: 'Judge a sample of finished tasks with a different model',
    options: [{ flags: '--rate <fraction>', default: '0.2', help: 'Share of tasks to judge' }],
    load: async () => (await import('../eval.js')).runEvalJudge as Fn,
  }),
  record({
    id: 'decide', path: ['decide'], usage: 'decide <kind> <id> <decision> [targetDir]',
    description: 'PM only: approve or reject a lesson, plan-change, style or escalation proposal',
    roles: ROLE_TABLE.filter((r) => r.verbs.includes('decide')).map((r) => r.id),
    options: [
      { flags: '--goal <text>', help: 'Goal id from the plan agreement, e.g. G1 (not needed for a lesson)' },
      {
        flags: '--serves <text>',
        help: 'Task the decision serves, in an agreed milestone, e.g. task-12 (not needed for a lesson)',
      },
      {
        flags: '--source <text>',
        help: 'Where the proposal came from: plan:<path>, contract:<name>, lesson:<id>, '
          + 'answer:<id> or finding:<id>, e.g. finding:f-3',
      },
      { flags: '--risk <text>', help: 'The risk of this decision' },
      { flags: '--reason <text>', help: 'Why (at most 300 characters)' },
    ],
    load: async () => {
      const { runDecide } = await import('../decide.js');
      return (kind, id, decision, dir, o) => runDecide(kind as string, id as string, decision as string,
        o as object, dir as string | undefined);
    },
  }),
  record({
    id: 'stop', path: ['stop'], usage: 'stop [targetDir]',
    description: 'Ask chat-run agents to stop writing (runner children ignore it)',
    options: [
      { flags: '--task <id>', help: 'Only the lane holding this task' },
      { flags: '--clear', help: 'Remove the stop flag' },
    ],
    load: () => gatedLoad('stop', async () => (await import('../stop.js')).runStop as Fn, 0),
  }),
];

export const DEV_RECORDS: CommandRecord[] = [
  record({
    id: 'dev.link', path: ['dev', 'link'], usage: 'link',
    description: 'Run this clone as the nativ command, hooks and MCP server (run again after a plugin update)',
    load: async () => (await import('../dev.js')).runDevLink as Fn,
  }),
  record({
    id: 'dev.unlink', path: ['dev', 'unlink'], usage: 'unlink',
    description: 'Go back to the published package and the plugin bundle',
    load: async () => (await import('../dev.js')).runDevUnlink as Fn,
  }),
  record({
    id: 'dev.status', path: ['dev', 'status'], usage: 'status',
    description: 'Show whether the command, hooks and MCP server run this clone or the published build',
    load: async () => (await import('../dev.js')).runDevStatus as Fn,
  }),
];

export const STUDIO_RECORDS: CommandRecord[] = [
  record({
    id: 'studio', path: ['studio'], usage: 'studio [targetDir]',
    description: 'Launch the local Nativ DB Studio web dashboard (alias for `db ui`)',
    options: [
      { flags: '-p, --port <port>', help: 'Port to listen on (default 4983)' },
      { flags: '--no-open', help: 'Do not open the browser automatically' },
    ],
    load: async () => (await import('../registry.js')).runStudio as Fn,
  }),
];

// Tools that exist only over MCP: no CLI command.
export const MCP_ONLY_RECORDS: CommandRecord[] = [
  {
    id: 'inbox', mcpTool: MCP_TOOLS['inbox'], humanOnly: false, roles: assignableRoles(),
    load: async () => { throw new Error('inbox has no CLI handler'); },
  },
];
