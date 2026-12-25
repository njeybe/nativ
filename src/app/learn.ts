// Learn use case: propose a lesson for later workers. It never approves one.
import path from 'node:path';
import { loadRuleEngine } from '../modules/guards/index.js';
import { redactSecrets, resolveMainRoot } from '../modules/state/index.js';
import { listLearnings, proposeLearning, proposeRuleLearning } from '../modules/learning/index.js';
import type { Learning } from '../modules/learning/index.js';
import { refused, type Refused } from './task-shared.js';

export interface LessonInput {
  dir?: string;
  insight: string;
  details?: string;
  role?: string;
  files?: string[];
  taskId?: string;
  proposedBy?: string;
}

export type LessonResult = { ok: true; learning: Learning } | Refused;

export function proposeLesson(input: LessonInput): LessonResult {
  const root = resolveMainRoot(path.resolve(input.dir || process.cwd()));
  try {
    const { dir, ...fields } = input;
    return { ok: true, learning: proposeLearning(root, fields) };
  } catch (err: any) {
    return refused('invalid', err.message);
  }
}

interface RuleInput extends LessonInput {
  raw: unknown;
  evidence?: Learning['evidence'];
  candidateId?: string;
  source?: 'suggested';
}

export async function proposeRule(input: RuleInput): Promise<LessonResult> {
  const root = resolveMainRoot(path.resolve(input.dir || process.cwd()));
  try {
    const engine = await loadRuleEngine();
    const configured = engine.loadRules(root);
    const taken = new Set(configured.map((rule) => rule.id));
    for (const item of listLearnings(root)) if (item.rule) taken.add(item.rule.rule.id);
    let number = 1;
    const next = () => 'RULE-' + String(number).padStart(3, '0');
    while (taken.has(next())) number++;
    const checked = engine.checkRuleDraft(input.raw, next(), () => engine.readContractFacts(root));
    if (!checked.ok) return refused('invalid-rule', checked.reason);
    const { draft } = checked;
    const existing = configured.find((rule) => engine.ruleKey(rule) === draft.key);
    if (existing) return refused('invalid', 'already enforced by ' + existing.id);
    if (configured.some((rule) => rule.id === draft.rule.id)) {
      return refused('invalid', draft.rule.id + ' is already in rules.');
    }
    const learning = proposeRuleLearning(root, {
      insight: redactSecrets(input.insight), details: engine.describeRule(draft.rule),
      rule: draft, taskId: input.taskId, proposedBy: input.proposedBy, evidence: input.evidence,
      source: input.source, candidateId: input.candidateId,
    });
    return { ok: true, learning };
  } catch (err: any) {
    return refused('invalid', redactSecrets(err.message));
  }
}
