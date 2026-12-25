import { proposeRule } from './learn.js';
import { draftLessons, type Complete } from '../modules/learning/index.js';
import { candidatesFile } from '../modules/learning/index.js';
import { loadCandidates, saveCandidates, type CandidateStore } from '../modules/learning/index.js';

export type { Complete };

/** Drafts suggested lessons for the mined store and saves the drafted marks. */
export async function draftAfterMining(
  root: string,
  store: CandidateStore,
  taskFiles: Map<string, string[]>,
  complete: Complete,
): Promise<void> {
  const filesOf = (id: string): string[] => taskFiles.get(id) ?? [];
  const drafted = await draftLessons(store, {
    root, complete, filesOf,
    async readRule(raw, input) {
      const result = await proposeRule({ ...input, raw, dir: root });
      if (result.ok) return result.learning;
      return result.code === 'invalid-rule' ? 'invalid' : null;
    },
  });
  // Reload so candidates mined meanwhile are kept; apply only the drafted marks.
  const file = candidatesFile(root);
  const latest = loadCandidates(file);
  const marks = new Map(drafted.candidates.filter((c) => c.status === 'drafted').map((c) => [c.id, c]));
  const candidates = latest.candidates.map((c) => marks.get(c.id) ?? c);
  saveCandidates(file, { ...latest, candidates });
}
