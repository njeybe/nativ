// Records for the plan, learn and style commands, plus the helpers the other record files share.
import { assignableRoles, HUMAN_ONLY_COMMANDS, MCP_TOOLS, ROLE_TABLE } from '../../modules/state/index.js';
import type { CommandHandler, CommandRecord, GroupSpec, OptionSpec } from './types.js';

export type Fn = (...a: unknown[]) => unknown;

export interface Def {
  id: string;
  path: string[];
  usage: string;
  description: string;
  options?: OptionSpec[];
  isDefault?: boolean;
  load: () => Promise<Fn>;
  roles?: string[];
}

// Loads a handler behind the part gate (see registry.ts); the registry stays lazy.
export async function gatedLoad(id: string, load: () => Promise<Fn>, dirIndex?: number): Promise<Fn> {
  return (await import('../registry.js')).gated(id, load, dirIndex);
}

export function record(def: Def): CommandRecord {
  const humanOnly = HUMAN_ONLY_COMMANDS.includes(def.id.replace('.', ' '));
  return {
    id: def.id,
    cli: {
      path: def.path,
      usage: def.usage,
      description: def.description,
      isDefault: def.isDefault,
      options: def.options ?? [],
    },
    mcpTool: MCP_TOOLS[def.id] ?? null,
    humanOnly,
    roles: humanOnly ? [] : def.roles ?? assignableRoles(),
    load: async () => (await def.load()) as CommandHandler,
  };
}

const collect = (value: string, prev: unknown = []): string[] => [...(prev as string[]), value];
const INT = (value: string): number => parseInt(value);
const JSON_OPT: OptionSpec = { flags: '--json', help: 'Output as JSON' };
const NOTE = (what: string): OptionSpec => ({ flags: '-n, --note <note>', help: `Why it was ${what}` });
const YES: OptionSpec = {
  flags: '-y, --yes', help: 'Skip the confirmation question (still needs a terminal)',
};
const STATUS: OptionSpec = { flags: '-s, --status <status>', help: 'proposed, approved or rejected' };
const ADD_DEPS: OptionSpec = { flags: '--add-deps <ids>', help: 'Comma-separated dependencies to add' };
const REMOVE_DEPS: OptionSpec = { flags: '--remove-deps <ids>', help: 'Comma-separated dependencies to remove' };
const ADD_FILES: OptionSpec = { flags: '--add-files <paths>', help: 'Comma-separated target files to add' };
const RETIRES: OptionSpec = {
  flags: '--retires-tests <paths>',
  help: 'Comma-separated tests/ files the task may delete ("" clears)',
};
const SKILLS: OptionSpec = {
  flags: '--skills <names>', help: 'Replace the comma-separated skill names (empty clears)',
};
const NOTES: OptionSpec = { flags: '--notes <text>', help: 'Replace the task notes' };
const VERIFY_TIMEOUT: OptionSpec = {
  flags: '--verify-timeout <ms>', help: 'Gate time limit in ms, 1000 to 3600000', parser: INT,
};
const VERIFY: OptionSpec = { flags: '--verify <command>', help: 'Replace the task verification command' };
const CHANGE: OptionSpec = { flags: '--change <kind>', help: 'Change kind: breaking, feature, fix or internal' };
const ACCEPTANCE_MAP: OptionSpec = {
  flags: '--acceptance-map <json or file>',
  help: 'Replace the whole acceptance map: JSON text, or a path to a JSON file',
};
const RELEASE: OptionSpec = { flags: '--release', help: 'Move a blocked task back to pending' };
export const EXPLAIN: OptionSpec = {
  flags: '--explain <json or file>',
  help: 'Plain explanation for the owner: JSON text, or a path to a JSON file (saved with the request)',
};
const STORED_JSON: OptionSpec = { flags: '--json', help: 'Output the stored record as JSON' };

export const PLAN_GROUPS: GroupSpec[] = [
  {
    name: 'learn',
    description: 'Project lessons the contracts do not capture: agents propose, a human approves',
  },
  { name: 'lessons', description: 'Mine recent work into lessons' },
  { name: 'plan', description: 'Changes to the plan: agents propose, a human approves' },
  { name: 'style', description: 'The learned code style of this project' },
];

const learnMod = () => import('../learn.js');
const lessonsMod = () => import('../lessons.js');
const planMod = () => import('../plan.js');
const styleMod = () => import('../style.js');

export const LEARN_RECORDS: CommandRecord[] = [
  record({
    id: 'learn.propose', path: ['learn', 'propose'], usage: 'propose <insight> [targetDir]',
    description: 'Propose a lesson for later workers (it waits for a human to approve it)',
    options: [
      { flags: '--role <role>', help: 'Only workers with this role see it' },
      {
        flags: '--files <globs>',
        help: 'Comma-separated files, dirs or globs; only tasks touching them see it',
      },
      { flags: '--task <taskId>', help: 'The task where it came up' },
      { flags: '-d, --details <details>', help: 'Longer explanation' },
      { flags: '--rule <json or file>', help: 'Project rule and its passing and failing examples' },
      { flags: '--by <who>', help: 'Who proposes it (defaults to NATIV_ROLE)' },
      EXPLAIN,
      { flags: '--json', help: 'Output the stored learning as JSON' },
    ],
    load: async () => (await learnMod()).runLearnPropose as Fn,
  }),
  record({
    id: 'learn.approve', path: ['learn', 'approve'], usage: 'approve <id> [targetDir]',
    description: 'Approve a proposed lesson so matching tasks carry it (interactive terminal only)',
    options: [NOTE('approved'), YES],
    load: async () => {
      const { runLearnDecide } = await learnMod();
      return (id, dir, o) => runLearnDecide(id as string, 'approved', dir as string, o as object);
    },
  }),
  record({
    id: 'learn.reject', path: ['learn', 'reject'], usage: 'reject <id> [targetDir]',
    description: 'Reject a proposed or approved lesson (interactive terminal only)',
    options: [NOTE('rejected'), YES],
    load: async () => {
      const { runLearnDecide } = await learnMod();
      return (id, dir, o) => runLearnDecide(id as string, 'rejected', dir as string, o as object);
    },
  }),
  record({
    id: 'learn.retire', path: ['learn', 'retire'], usage: 'retire <id> [targetDir]',
    description: 'Retire an approved lesson so tasks stop carrying it (owner only)',
    options: [NOTE('retired')],
    load: async () => (await learnMod()).runLearnRetire as Fn,
  }),
  record({
    id: 'learn.list', path: ['learn', 'list'], usage: 'list [targetDir]', description: 'List lessons',
    options: [
      STATUS,
      { flags: '--role <role>', help: 'Only lessons scoped to this role' },
      JSON_OPT,
    ],
    load: async () => (await learnMod()).runLearnList as Fn,
  }),
  record({
    id: 'lessons.mine', path: ['lessons', 'mine'], usage: 'mine [targetDir]',
    description: 'Mine recent work, draft lessons and file architect and owner routes',
    load: async () => (await lessonsMod()).runLessonsMine as Fn,
  }),
];

export const PLAN_RECORDS: CommandRecord[] = [
  record({
    id: 'plan.propose', path: ['plan', 'propose'], usage: 'propose [taskId] [targetDir]',
    description: 'Propose a change to one task, or a refactor task (it waits for a human to approve it)',
    options: [
      {
        flags: '--reason <why>',
        help: 'Why the plan should change (at most 500 characters); a refactor defaults to its hotspot facts',
      },
      {
        flags: '--refactor <file>',
        help: 'Propose a task that refactors this hotspot file without changing behaviour',
      },
      { flags: '--files <paths>', help: 'With --refactor: more target files, comma-separated' },
      { flags: '--task <taskId>', help: 'The task where it came up' },
      { flags: '--by <who>', help: 'Who proposes it (defaults to NATIV_AGENT_ID or NATIV_ROLE)' },
      ADD_DEPS, REMOVE_DEPS, ADD_FILES, RETIRES, NOTES, VERIFY_TIMEOUT, VERIFY, ACCEPTANCE_MAP, RELEASE,
      EXPLAIN,
      { flags: '--drop', help: 'Drop the task (excludes every other change option)' },
      { flags: '--replaced-by <taskId>', help: 'With --drop: the task that takes over its dependents' },
      STORED_JSON,
    ],
    load: async () => (await planMod()).runPlanPropose as Fn,
  }),
  record({
    id: 'plan.edit', path: ['plan', 'edit'], usage: 'edit <taskId> [targetDir]',
    description: 'Architect edit of one task, applied now and recorded in the review digest',
    roles: ROLE_TABLE.filter((r) => r.verbs.includes('plan edit')).map((r) => r.id),
    options: [
      { flags: '--reason <why>', help: 'Why the plan changes (required)' },
      ADD_DEPS, REMOVE_DEPS,
      { flags: '--set-deps <ids>', help: 'Replace the dependency list' },
      ADD_FILES, RETIRES, SKILLS, NOTES, VERIFY_TIMEOUT, VERIFY, CHANGE, ACCEPTANCE_MAP, RELEASE, STORED_JSON,
    ],
    load: async () => (await planMod()).runPlanEdit as Fn,
  }),
  record({
    id: 'plan.approve', path: ['plan', 'approve'], usage: 'approve <id> [targetDir]',
    description: 'Approve a plan change and apply it (interactive terminal only)',
    options: [NOTE('approved'), YES],
    load: async () => {
      const { runPlanDecide } = await planMod();
      return (id, dir, o) => runPlanDecide(id as string, 'approved', dir as string, o as object);
    },
  }),
  record({
    id: 'plan.reject', path: ['plan', 'reject'], usage: 'reject <id> [targetDir]',
    description: 'Reject a plan change; the plan is not touched (interactive terminal only)',
    options: [NOTE('rejected'), YES],
    load: async () => {
      const { runPlanDecide } = await planMod();
      return (id, dir, o) => runPlanDecide(id as string, 'rejected', dir as string, o as object);
    },
  }),
  record({
    id: 'plan.agree', path: ['plan', 'agree'], usage: 'agree [targetDir]',
    description: 'Agree the plan: record the open milestones and their tasks (interactive terminal only)',
    options: [
      { flags: '--milestone <ids>', help: 'Comma-separated milestone ids (default: every open one)' },
      {
        flags: '--goal <G1=text@areas>', parser: collect,
        help: 'Goal with comma-separated file areas, e.g. "G1=Fix login@src/auth/"; repeatable',
      },
      YES,
    ],
    load: async () => (await planMod()).runPlanAgree as Fn,
  }),
  record({
    id: 'plan.features', path: ['plan', 'features'], usage: 'features <file> [targetDir]',
    description: 'Write the feature map from a JSON file (owner only, interactive terminal only)',
    options: [YES, JSON_OPT],
    load: async () => (await planMod()).runPlanFeatures as Fn,
  }),
  record({
    id: 'plan.modules', path: ['plan', 'modules'], usage: 'modules [file] [targetDir]',
    description: 'Write the module map from a JSON file (owner only, interactive terminal only)',
    options: [YES, JSON_OPT],
    load: async () => (await planMod()).runPlanModules as Fn,
  }),
  record({
    id: 'plan.suggest-modules', path: ['plan', 'suggest-modules'], usage: 'suggest-modules [targetDir]',
    description: 'Print a first module map from the code as JSON; writes nothing',
    load: async () => (await planMod()).runPlanSuggestModules as Fn,
  }),
  record({
    id: 'plan.list', path: ['plan', 'list'], usage: 'list [targetDir]',
    description: 'List plan changes; proposed ones show a fresh check',
    options: [STATUS, { flags: '--task <taskId>', help: 'Only changes to this task' }, JSON_OPT],
    load: async () => (await planMod()).runPlanList as Fn,
  }),
];

export const STYLE_RECORDS: CommandRecord[] = [
  record({
    id: 'style.scan', path: ['style', 'scan'], usage: 'scan [targetDir]',
    description: 'Measure the repository and write .ai/code_style.json',
    options: [{ flags: '--dry-run', help: 'Print the result without writing' }, JSON_OPT],
    load: () => gatedLoad('style.scan', async () => (await styleMod()).runStyleScan as Fn, 0),
  }),
  record({
    id: 'style.show', path: ['style', 'show'], usage: 'show [targetDir]',
    description: 'Print the project style rules',
    options: [
      { flags: '--files <list>', help: 'Print the style summary for these comma-separated files' },
      JSON_OPT,
    ],
    load: () => gatedLoad('style.show', async () => (await styleMod()).runStyleShow as Fn, 0),
  }),
  record({
    id: 'style.decide', path: ['style', 'decide'], usage: 'decide <rule> [targetDir]',
    description: 'Settle a style conflict: follow "nativ" or "codebase" (human only)',
    options: [{ flags: '--follow <choice>', help: 'nativ or codebase', required: true }, YES],
    load: async () => {
      const { runStyleDecide } = await import('../style-decide.js');
      return (rule, dir, o) => runStyleDecide(rule as string, (o as any).follow, dir as string, o as object);
    },
  }),
];
