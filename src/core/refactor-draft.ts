import fs from 'node:fs';
import path from 'node:path';
import type { TaskDraft } from './plan-changes.js';

/** nativ · Builds the draft of a refactor task for one hotspot file, from the hotspot facts. */

/** The facts of one file that the draft quotes; a scored hotspot has them all. */
export interface RefactorFacts {
  path: string;
  module: string | null;
  taskChanges: number;
  findings: { high: number; medium: number; low: number };
  baselined: Record<string, number>;
  lines: number;
}

export interface RefactorInput {
  file: string;
  files?: string[];
  verify?: string;
  facts?: RefactorFacts;
  reason?: string;
}

export type RefactorDraft = { draft: TaskDraft; reason: string } | { error: string };

const NO_TEST_SCRIPT = 'echo "Error: no test specified" && exit 1';

/** The package.json test script as a command, or null when the project has none. */
export function projectTestCommand(root: string): string | null {
  const file = path.join(root, 'package.json');
  if (!fs.existsSync(file)) return null;
  const pkg = JSON.parse(fs.readFileSync(file, 'utf8')) as { scripts?: Record<string, string> };
  const script = pkg.scripts?.test;
  return script && script !== NO_TEST_SCRIPT ? 'npm test' : null;
}

function baselineText(baselined: Record<string, number>): string {
  const rules = Object.entries(baselined).map(([rule, count]) => `${rule} (${count})`);
  return rules.length ? rules.join(', ') : 'none';
}

function describe(facts: RefactorFacts): string {
  const { findings } = facts;
  return [
    `${facts.path} is a hotspot: ${facts.lines} lines, changed by ${facts.taskChanges} completed tasks,`,
    `${findings.high} high, ${findings.medium} medium and ${findings.low} low findings.`,
    `Baselined rules: ${baselineText(facts.baselined)}.`,
    'It must stay true: the same tests pass, the same public exports stay, no new baseline entries.',
  ].join(' ');
}

function hotspotReason(facts: RefactorFacts): string {
  const total = facts.findings.high + facts.findings.medium + facts.findings.low;
  return `${facts.path} is a hotspot: ${facts.taskChanges} task changes, ${total} findings, ${facts.lines} lines.`;
}

/** The task draft for a hotspot file; refuses when the file, its facts or a verify command are missing. */
export function buildRefactorDraft(root: string, input: RefactorInput): RefactorDraft {
  const file = input.file;
  if (!fs.existsSync(path.join(root, file))) return { error: `${file} does not exist.` };
  if (!input.facts) return { error: `${file} is not a hotspot in the last 30 days, so it has no refactor draft.` };
  const verify = input.verify ?? projectTestCommand(root);
  if (!verify) {
    return { error: 'No verification command: pass --verify, or add a "test" script to package.json.' };
  }
  const facts = input.facts;
  const targetFiles = [...new Set([file, ...(input.files ?? [])])];
  const draft: TaskDraft = {
    title: `Refactor ${file} without changing behaviour`,
    description: describe(facts),
    assignedSubagent: 'backend',
    dependencies: [],
    targetFiles,
    verificationCommand: verify,
    changeKind: 'internal',
    acceptanceCriteria: [
      'The same tests pass',
      'The same public exports stay',
      'No new baseline entries are added',
    ],
    refactor: { file, ...(facts.module ? { module: facts.module } : {}) },
  };
  return { draft, reason: input.reason ?? hotspotReason(facts) };
}
