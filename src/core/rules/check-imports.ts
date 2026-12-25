import { matchesTarget } from '../../modules/state/index.js';
import { targetLabel, type ImportTarget } from './import-graph.js';
import type { RuleCheck, RuleHit } from './rule-types.js';

export function matchesImport(pattern: string, target: ImportTarget): boolean {
  if (target.kind === 'file') return matchesTarget(target.path, pattern);
  const name = target.name.replace(/^node:/, '');
  const spec = pattern.replace(/^node:/, '');
  const base = name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/');
  return matchesTarget(name, spec) || matchesTarget(base, spec) || name.startsWith(spec + '/');
}

export const checkImports: RuleCheck = ({ rule, files, graph }) => {
  const hits: RuleHit[] = [];
  const forbidden = (target: ImportTarget) => rule.forbid?.some((p) => matchesImport(p, target)) ?? false;
  for (const file of files) {
    for (const ref of graph.refs(file)) {
      if (rule.allowTypeImports && ref.typeOnly) continue;
      const { line, text, target } = ref;
      const label = targetLabel(target);
      if (rule.allow) {
        if (rule.allow.some((p) => matchesImport(p, target))) continue;
        const message = 'imports ' + label + ', which is not on the allowed list';
        hits.push({ file, line, text, what: label, message });
      } else if (forbidden(target)) {
        hits.push({ file, line, text, what: label, message: 'imports ' + label });
      } else if (target.kind === 'file') {
        for (const name of ref.names) {
          const trace = graph.trace(target.path, name, forbidden);
          if (!trace || (rule.allowTypeImports && trace.typeOnly)) continue;
          const what = targetLabel(trace.target) + ' through ' + label;
          hits.push({ file, line, text, what, message: 'imports ' + what, path: [file, ...trace.path] });
          break;
        }
      }
    }
  }
  return hits;
};
