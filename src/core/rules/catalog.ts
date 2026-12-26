export interface ShippedRule {
  id: string;
  /** The setting that holds the rule's mode. */
  setting: string;
  /** What the rule looks at. */
  scope: string;
  reason: string;
  fix: string;
}

export const SHIPPED_RULES = {
  'long-line': {
    id: 'NATIV-SHAPE-001',
    setting: 'codeStyle.mode',
    scope: "the task's target files",
    reason: 'Long lines are hard to read and review.',
    fix: 'Split the line into shorter steps.',
  },
  'long-comment': {
    id: 'NATIV-SHAPE-002',
    setting: 'codeStyle.mode',
    scope: "the task's target files",
    reason: 'Long comments hide what the code does and go stale.',
    fix: 'Cut the comment to the reason in one or two lines, or rename the code so it explains itself.',
  },
  'config-fallback': {
    id: 'NATIV-CONFIG-001',
    setting: 'codeStyle.configFallback',
    scope: "the task's target files",
    reason: 'An unset variable that falls back to an empty value hides a broken setup.',
    fix: 'Fail loudly and name the variable; mark the line nativ-allow-fallback only if it may really be empty.',
  },
  'style-drift': {
    id: 'NATIV-STYLE-001',
    setting: 'codeStyle.styleDrift',
    scope: "the task's target files",
    reason: "The code departs from the project's recorded style.",
    fix: 'Match the style of the surrounding files.',
  },
  'undocumented-route': {
    id: 'NATIV-API-001',
    setting: 'contractDrift.mode',
    scope: "the task's target files",
    reason: 'A route that is not in the API contract cannot be reviewed or relied on.',
    fix: 'Propose the route as a contract change with nativ task propose-patch, or remove it.',
  },
  'missing-route': {
    id: 'NATIV-API-002',
    setting: 'contractDrift.missingRoutes',
    scope: 'the whole project',
    reason: 'The API contract promises a route that no code serves.',
    fix: 'Add the route to the code, or propose removing it from the contract.',
  },
  'refactor-behaviour': {
    id: 'NATIV-REFACTOR-001',
    setting: 'none: a refactor task always blocks',
    scope: "a refactor task's test results",
    reason: 'A refactor must keep every test that passed before, and the acceptance criteria.',
    fix: 'Restore the behaviour the test checks, or fix the test only if the behaviour change is intended.',
  },
  'refactor-exports': {
    id: 'NATIV-REFACTOR-002',
    setting: 'none: a refactor task always blocks',
    scope: "a refactor task's module exports",
    reason: 'A refactor must not change the names a module exports without a decision.',
    fix: 'Keep the export, or declare the new name in the module map.',
  },
  'refactor-baseline': {
    id: 'NATIV-REFACTOR-003',
    setting: 'none: a refactor task always blocks',
    scope: "a refactor task's files and their rule baseline",
    reason: 'A refactor must not add a rule violation to the baseline, and must remove one when it has any.',
    fix: 'Fix the violation in the code instead of accepting it, and remove the baseline entries it fixed.',
  },
  'ui-missing-file': {
    id: 'NATIV-UI-001',
    setting: 'contractDrift.mode',
    scope: "the task's target files",
    reason: "The UI spec's component map names a file that does not exist.",
    fix: 'Create the file where the map says, or propose a contract change.',
  },
  'ui-missing-component': {
    id: 'NATIV-UI-002',
    setting: 'contractDrift.mode',
    scope: "the task's target files",
    reason: "The UI spec's component map names a component that its file does not define.",
    fix: 'Define the component in that file, or propose a contract change.',
  },
} as const satisfies Record<string, ShippedRule>;

export type ShippedKind = keyof typeof SHIPPED_RULES;
