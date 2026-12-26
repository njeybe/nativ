import { matchesTarget, type MasterPlanTask } from '../../modules/state/index.js';
import { POLICY_KINDS, type PolicyKind, type PolicyRule } from '../../modules/settings/index.js';

type PolicyTask = Pick<MasterPlanTask, 'targetFiles' | 'changeKind'>;

/** What the rules that cover a task ask for, and which rule asked for each part. */
export interface TaskPolicy {
  rules: string[];
  kind?: PolicyKind;
  review: boolean;
  regression: boolean;
  mode?: 'block';
  /** The first rule behind each requirement, for the message. */
  by: { kind?: string; review?: string; regression?: string };
}

function covers(task: PolicyTask, rule: PolicyRule): boolean {
  if (rule.changeKind !== undefined && rule.changeKind === task.changeKind) return true;
  const files = rule.files ?? [];
  return (task.targetFiles ?? []).some((file) => files.some((pattern) => matchesTarget(file, pattern)));
}

/** True when a check of this kind is as strong as the policy kind. */
export function kindMeets(checkKind: string, wanted: PolicyKind): boolean {
  const rankKind = checkKind === 'property' ? 'unit' : checkKind;
  const rank = POLICY_KINDS.indexOf(rankKind as PolicyKind);
  return rank >= POLICY_KINDS.indexOf(wanted);
}

/** Merges the rules that cover a task: the strongest kind, any true flag, block over warn. */
export function policyFor(task: PolicyTask, policy: PolicyRule[]): TaskPolicy {
  const out: TaskPolicy = { rules: [], review: false, regression: false, by: {} };
  for (const rule of policy) {
    if (!covers(task, rule)) continue;
    out.rules.push(rule.name);
    const { kind, review, regression, mode } = rule.require;
    if (kind && (!out.kind || POLICY_KINDS.indexOf(kind) > POLICY_KINDS.indexOf(out.kind))) {
      out.kind = kind;
      out.by.kind = rule.name;
    }
    if (review && !out.review) {
      out.review = true;
      out.by.review = rule.name;
    }
    if (regression && !out.regression) {
      out.regression = true;
      out.by.regression = rule.name;
    }
    if (mode === 'block') out.mode = 'block';
  }
  return out;
}
