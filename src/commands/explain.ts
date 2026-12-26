import pc from 'picocolors';
import {
  EXPLANATION_KINDS, type ExplanationKind, readExplanationRecord, riskLine, reversibleLine, type StoredExplanation,
} from '../modules/governance/index.js';
import { loadSubject, subjectKey, writeExplanation } from '../modules/execution/index.js';
import { getPlanPath } from './task/task-common.js';

export interface ExplainOptions {
  /** Writes a simpler explanation from the one shown now. */
  again?: boolean;
  json?: boolean;
  dir?: string;
}

function fail(message: string): null {
  console.error(pc.red(`\n✖ ${message}\n`));
  process.exitCode = 1;
  return null;
}

function isKind(kind: string): kind is ExplanationKind {
  return (EXPLANATION_KINDS as readonly string[]).includes(kind);
}

function printEntry(entry: StoredExplanation, json: boolean | undefined): StoredExplanation {
  if (json) {
    console.log(JSON.stringify(entry, null, 2));
    return entry;
  }
  const e = entry.explanation;
  console.log(`\n${pc.bold(e.question)}\n`);
  console.log(`  If you say yes (${e.yesLabel}): ${e.yesEffect}`);
  console.log(`  If you say no (${e.noLabel}): ${e.noEffect}`);
  console.log(`  ${riskLine(e)}`);
  console.log(`  ${reversibleLine(e)}`);
  console.log(`  Advice: ${e.advice === 'none' ? 'none given' : `${e.advice}. ${e.adviceReason}`}`);
  const writer = entry.author.from === 'request' ? entry.author.role : 'nativ';
  const model = entry.author.model ? ` (${entry.author.model})` : '';
  console.log(pc.dim(`\n  Written by ${writer}${model}, ${entry.author.from}, ${entry.savedAt}\n`));
  return entry;
}

/** Shows the plain explanation of a record, writing one when none is saved; it decides nothing. */
export async function runExplain(kind: string, id: string, options: ExplainOptions = {}) {
  const { targetDir } = getPlanPath(options.dir);
  if (!isKind(kind)) return fail(`kind must be one of: ${EXPLANATION_KINDS.join(', ')}.`);
  const subject = loadSubject(targetDir, kind, id);
  if (!subject) return fail(`No ${kind} record has the id ${id}.`);
  const key = subjectKey(subject);
  const current = readExplanationRecord(targetDir, key);
  if (current && !options.again) return printEntry(current, options.json);
  const result = await writeExplanation(targetDir, subject, {
    from: current ? 'rewrite' : 'review',
    previous: options.again ? current?.explanation : undefined,
  });
  if (!result.saved) return fail(result.errors.map((e) => e.message).join(' '));
  return printEntry(result.entry, options.json);
}
