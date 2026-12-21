import { matchesTarget } from '../../modules/state/index.js';
import { checkCycles } from './check-cycles.js';
import { checkImports } from './check-imports.js';
import { createGraph } from './import-graph.js';
import { loadRules } from './rule-config.js';
import { diskFiles, isScript, type RuleFiles } from './rule-files.js';
import type { OpenHit, ProjectRule, RuleCheck, RuleCheckName, RuleFinding, RuleReport } from './rule-types.js';

export interface RunRulesOptions {
  targets?: string[];
  only?: string;
  rules?: ProjectRule[];
}

const checks: Record<RuleCheckName, RuleCheck> = { imports: checkImports, cycles: checkCycles };

function compare(a: OpenHit, b: OpenHit): number {
  return a.rule.mode.localeCompare(b.rule.mode) || a.file.localeCompare(b.file)
    || a.line - b.line || a.rule.id.localeCompare(b.rule.id);
}

export function evaluateRules(rules: ProjectRule[], source: RuleFiles, o: { targets?: string[] } = {}): RuleReport {
  const report: RuleReport = { rules: [], open: [], notes: [] };
  const active = rules.filter((rule) => rule.mode !== 'off');
  if (!active.length) return report;
  const graph = createGraph(source);
  for (const rule of active) {
    const { id, check, mode } = rule;
    const covered = source.list.filter((file) => rule.files.some((p) => matchesTarget(file, p))
      && !rule.except.some((p) => matchesTarget(file, p)));
    const scope = covered.filter(isScript);
    if (!o.targets && !covered.length) {
      report.notes.push(id + ' covers no file; check its files patterns.');
    } else if (!o.targets && !scope.length) {
      report.notes.push(id + ' covers ' + covered.length + ' files, none of them JavaScript or TypeScript.');
    }
    const files = scope.filter((file) => !o.targets || o.targets.some((p) => matchesTarget(file, p)));
    const hits = checks[check]({ rule, files, scope, graph, source });
    report.rules.push({ id, check, mode, files: files.length, open: hits.length, accepted: 0 });
    for (const hit of hits) report.open.push({ ...hit, rule });
  }
  if (!o.targets && source.tooLarge.size) {
    report.notes.push(source.tooLarge.size + ' files over 512 KB were not read.');
  }
  report.open.sort(compare);
  return report;
}

export function runProjectRules(root: string, o: RunRulesOptions = {}): RuleReport | null {
  const rules = (o.rules ?? loadRules(root)).filter((r) => r.mode !== 'off' && (!o.only || r.id === o.only));
  return rules.length ? evaluateRules(rules, diskFiles(root), o) : null;
}

export function toFinding({ rule, file, line, message, path }: OpenHit): RuleFinding {
  const { id, mode, reason, fix } = rule;
  if (mode === 'off') throw new Error('Cannot report a disabled rule ' + id);
  return { rule: id, mode, reason, fix, file, line, message, ...(path && { path }) };
}
