import { isEntry } from './module-map.js';
import { isScript } from './rule-files.js';
import type { RuleCheck, RuleHit } from './rule-types.js';

// Each name an entry exports must be declared by its module; a declared name no entry exports is a note.
// An entry may be a glob: every project script it matches is an entry file.
export const checkExports: RuleCheck = ({ rule, map, files, source, graph, notes }) => {
  if (!map) return [];
  const hits: RuleHit[] = [];
  for (const [moduleName, spec] of Object.entries(map.modules)) {
    const patterns = spec.entry;
    if (patterns === undefined) continue;
    const entryFiles = source.list.filter((file) => isScript(file) && isEntry(patterns, file));
    for (const pattern of patterns) {
      if (!source.list.some((file) => isEntry([pattern], file))) {
        notes.push(`${rule.id} entry ${pattern} for module ${moduleName} matches no file.`);
      }
    }
    if (spec.exports === undefined) continue;
    const declared = new Set(spec.exports);
    const exported = new Set<string>();
    for (const entry of entryFiles) {
      const names = graph.exportNames(entry);
      for (const name of names) exported.add(name);
      if (!files.includes(entry)) continue;
      for (const name of names.filter((exportName) => !declared.has(exportName))) {
        hits.push({
          file: entry,
          line: 1,
          text: name,
          what: `${moduleName} exports ${name}`,
          message: `module ${moduleName} exports ${name}, which the module map does not declare`,
        });
      }
    }
    for (const name of spec.exports.filter((exportName) => !exported.has(exportName))) {
      notes.push(`${rule.id} lists ${name} for module ${moduleName}, which no entry file exports.`);
    }
  }
  return hits;
};
