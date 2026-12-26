import { validateDraft } from './rule-draft.js';
import { matchesTarget } from '../../modules/state/index.js';
import { checkCode } from './check-code.js';
import { checkDesignTokens, coversColors } from './check-colors.js';
import { checkDbTables, checkRawSql } from './check-sql.js';
import { readContractFacts, type ContractFacts } from './contract-facts.js';
import { checkCycles } from './check-cycles.js';
import { checkImports } from './check-imports.js';
import { checkModules } from './check-modules.js';
import { checkExports } from './check-exports.js';
import { createGraph } from './import-graph.js';
import { loadModuleMap, type ModuleMap } from './module-map.js';
import { loadBaseline, matchBaseline, saveBaseline, type BaselineEntry } from './rule-baseline.js';
import { loadRules } from './rule-config.js';
import { diskFiles, isScript, type RuleFiles } from './rule-files.js';
import type { OpenHit, ProjectRule, RuleCheck, RuleCheckName, RuleFinding, RuleReport } from './rule-types.js';

export { loadBaseline, loadRules };

export interface RunRulesOptions {
  targets?: string[];
  entries?: BaselineEntry[];
  only?: string;
  facts?: () => ContractFacts;
  modules?: () => ModuleMap | null;
  rules?: ProjectRule[];
}

const checks: Record<RuleCheckName, RuleCheck> = {
  imports: checkImports, cycles: checkCycles, code: checkCode,
  'raw-sql': checkRawSql, 'db-tables': checkDbTables, 'design-tokens': checkDesignTokens,
  modules: checkModules, exports: checkExports,
};

const MAP_CHECKS: RuleCheckName[] = ['modules', 'exports'];

function compare(a: OpenHit, b: OpenHit): number {
  return a.rule.mode.localeCompare(b.rule.mode) || a.file.localeCompare(b.file)
    || a.line - b.line || a.rule.id.localeCompare(b.rule.id);
}

export function evaluateRules(rules: ProjectRule[], source: RuleFiles, o: RunRulesOptions = {}): RuleReport {
  const entries = (o.entries ?? []).filter((e) => (!o.only || e.rule === o.only)
    && (!o.targets || o.targets.some((p) => matchesTarget(e.file, p))));
  const stale = o.targets || o.only ? [] : entries.filter((e) => !rules.some((r) => r.id === e.rule));
  const report: RuleReport = { rules: [], open: [], notes: [], stale, matched: [] };
  const active = rules.filter((rule) => rule.mode !== 'off' && (!o.only || rule.id === o.only));
  if (!active.length) return report;
  let facts: ContractFacts | undefined;
  let map: ModuleMap | null | undefined;
  const graph = createGraph(source);
  for (const rule of active) {
    const { id, check, mode } = rule;
    const covered = source.list.filter((file) => rule.files.some((p) => matchesTarget(file, p))
      && !rule.except.some((p) => matchesTarget(file, p)));
    const scope = covered.filter(check === 'design-tokens' ? coversColors : isScript);
    if (check === 'db-tables' || check === 'design-tokens') {
      facts ??= o.facts?.();
      if (check === 'db-tables' && !facts?.tables?.size) {
        report.notes.push(id + ' checks nothing: the database contract names no tables.');
      }
      if (check === 'design-tokens' && !facts?.colors?.size) {
        report.notes.push(id + ' checks nothing: the UI spec has no approved color tokens.');
      }
    }
    if (MAP_CHECKS.includes(check)) {
      if (map === undefined) map = o.modules?.() ?? null;
      if (map === null) report.notes.push(id + ' checks nothing: the project has no module map.');
    }
    if (!o.targets && !covered.length) {
      report.notes.push(id + ' covers no file; check its files patterns.');
    } else if (!o.targets && !scope.length && check !== 'design-tokens') {
      report.notes.push(id + ' covers ' + covered.length + ' files, none of them JavaScript or TypeScript.');
    }
    const files = scope.filter((file) => !o.targets || o.targets.some((p) => matchesTarget(file, p)));
    const hits = checks[check]({
      rule, files, scope, graph, source, facts, map: map ?? null, notes: report.notes,
    });
    const match = matchBaseline(id, hits, entries);
    report.rules.push({
      id, check, mode, files: files.length, open: match.open.length, accepted: match.matched.length,
    });
    report.stale.push(...match.stale);
    report.matched.push(...match.matched);
    for (const hit of match.open) report.open.push({ ...hit, rule });
  }
  if (!o.targets && source.tooLarge.size) {
    report.notes.push(source.tooLarge.size + ' files over 512 KB were not read.');
  }
  report.open.sort(compare);
  return report;
}

export function runProjectRules(root: string, o: RunRulesOptions = {}): RuleReport | null {
  const rules = o.rules ?? loadRules(root);
  const entries = o.entries ?? loadBaseline(root);
  const active = rules.some((r) => r.mode !== 'off' && (!o.only || r.id === o.only));
  if (!active && (o.only || o.targets || !entries.some((e) => !rules.some((r) => r.id === e.rule)))) return null;
  const modules = () => loadModuleMap(root);
  return evaluateRules(rules, diskFiles(root), {
    facts: () => readContractFacts(root), modules, ...o, entries,
  });
}

export function toFinding({ rule, file, line, message, path }: OpenHit): RuleFinding {
  const { id, mode, reason, fix } = rule;
  if (mode === 'off') throw new Error('Cannot report a disabled rule ' + id);
  return { rule: id, mode, reason, fix, file, line, message, ...(path && { path }) };
}

export { checkoutRoot } from './rule-files.js';
export { baselinePath } from './rule-baseline.js';
export { formatFinding } from './findings.js';
export type { RuleReport };

export function acceptFindings(root: string, report: RuleReport, audit: Pick<BaselineEntry, 'by' | 'reason' | 'at'>) {
  const { matched, stale, open } = report;
  saveBaseline(root, (entries) => {
    // Compare the reviewed groups under the lock, including duplicate imports and concurrent additions.
    const reviewed = [...stale, ...matched.map((pair) => pair.entry)];
    const group = ({ rule, file, what }: BaselineEntry) => JSON.stringify([rule, file, what]);
    const covered = new Set(reviewed.map(group));
    for (const { rule, file, what } of open) covered.add(JSON.stringify([rule.id, file, what]));
    const remaining = entries.filter((entry) => !covered.has(group(entry)));
    const current = entries.filter((entry) => covered.has(group(entry)));
    const snapshot = (list: BaselineEntry[]) => JSON.stringify(list.map((entry) => JSON.stringify(entry)).sort());
    if (snapshot(current) !== snapshot(reviewed)) {
      throw new Error('The baseline changed during review. Run the check again.');
    }
    for (const { entry, hit } of matched) remaining.push({ ...entry, text: hit.text });
    for (const { rule, file, what, text } of open) remaining.push({ ...audit, rule: rule.id, file, what, text });
    return remaining;
  });
  return { accepted: open.length, dropped: stale.length };
}

export { describeRule, ruleKey, type RuleDraft, type RuleExamples } from './rule-draft.js';
export { readContractFacts };
export type { ProjectRule };

export function checkRuleDraft(raw: unknown, id: string, facts?: () => ContractFacts) {
  return validateDraft(raw, id, (rule, files) => evaluateRules([rule], files, { facts }).open.length);
}
