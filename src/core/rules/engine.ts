import fs from 'node:fs';
import { diskFiles } from './rule-files.js';
import { baselinePath, saveBaseline, type BaselineEntry } from './rule-baseline.js';

export const loadRuleEngine = () => import('./run-rules.js');

export { checkModuleMap, isEntry, loadModuleMap, moduleOf, overlaps } from './module-map.js';
export type { ModuleMap, ModuleProblem, ModuleSpec } from './module-map.js';
export { loadBaseline } from './rule-baseline.js';
export type { BaselineEntry } from './rule-baseline.js';
export type { RuleFiles } from './rule-files.js';

/**
 * Drops the entries of these files that no longer match a hit, under the baseline lock.
 * It only removes: an unreadable file keeps its entries, and a failed run changes nothing.
 */
export async function shrinkBaseline(root: string, targets: string[], taskId?: string): Promise<BaselineEntry[]> {
  if (!fs.existsSync(baselinePath(root))) return [];
  const engine = await loadRuleEngine();
  let dropped: BaselineEntry[] = [];
  saveBaseline(root, (entries) => {
    const report = engine.runProjectRules(root, { targets, entries });
    if (!report?.stale.length) return entries;
    // A file that cannot be read says nothing about its entries, so they stay.
    const source = diskFiles(root);
    // The stale entries are the objects passed in, so identity drops each one once, even identical copies.
    dropped = report.stale.filter((entry) => source.read(entry.file) !== null);
    const gone = new Set(dropped);
    return entries.filter((entry) => !gone.has(entry));
  }, { reason: 'shrink', taskId });
  return dropped;
}
