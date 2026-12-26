import type { RuleCheck, RuleHit } from './rule-types.js';

// Each name an entry exports must be declared by its module; a declared name no entry exports is a note.
export const checkExports: RuleCheck = ({ rule, map, files, graph, notes }) => {
  if (!map) return [];
  const hits: RuleHit[] = [];
  for (const [moduleName, spec] of Object.entries(map.modules)) {
    if (spec.exports === undefined || spec.entry === undefined) continue;
    const declared = new Set(spec.exports);
    const exported = new Set<string>();
    for (const entry of spec.entry) {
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
