import { listLearnings, overlaps, proposeLearning, type Learning } from '../learnings.js';
import { redactSecrets } from '../../modules/state/index.js';
import { overThreshold, type Candidate, type CandidateStore } from './candidates.js';
import { routeCandidate, type FilesOf } from './route.js';

const MAX_DRAFT = 300;

/** One model call: prompt in, text out. */
export type Complete = (prompt: string) => Promise<string>;

export interface DraftDeps {
  root: string;
  complete: Complete;
  readRule?: (raw: unknown, input: Suggested) => Promise<Learning | 'invalid' | null>;
  filesOf: FilesOf;
  /** Task notes and PM answers for the evidence tasks. */
  notesOf?: (taskId: string) => string;
}

interface Suggested {
  insight: string;
  candidateId: string;
  source: 'suggested';
  evidence: Array<{ taskId: string; eventId: string }>;
}

function rulePrompt(c: Candidate, root: string): string[] {
  const nearby = listLearnings(root).filter((l) => {
    if (l.status !== 'approved' && l.status !== 'proposed') return false;
    const files = l.rule?.rule.files ?? l.files;
    return files?.some((file) => overlaps(c.area, file));
  });
  return [
    'If a mechanical check can prevent this mistake, return only one JSON object instead:',
    '{"rule":{"check":"imports","files":["src/**"],"forbid":["pg"],"reason":"why","fix":"how"},'
      + '"examples":{"pass":{"src/a.ts":"export {}"},"fail":{"src/b.ts":"require(\'pg\')"}}}',
    'Checks: imports (forbid or allow, optional allowTypeImports), code (forbid snippets), cycles,',
    'raw-sql, db-tables, design-tokens. Optional except patterns. Supply 1-5 files per side, max 2000 chars each.',
    ...nearby.slice(-5).map((l) => 'Related lesson: ' + l.insight),
  ];
}

function packet(c: Candidate, deps: DraftDeps): string {
  const tasks = [...new Set(c.evidence.map((e) => e.taskId))];
  const lines = tasks.map((t) => `${t}: ${deps.notesOf?.(t) ?? ''} files: ${deps.filesOf(t).join(', ')}`);
  const head = `Fingerprint ${c.fingerprint}, kind ${c.kind}, area ${c.area}, codes ${c.codes.join(' ')}`;
  const ask = `Write one lesson of at most ${MAX_DRAFT} characters for future workers.`;
  const rules = deps.readRule ? rulePrompt(c, deps.root) : [];
  return redactSecrets([ask, ...rules, head, ...lines].join('\n'));
}

function prose(text: string): boolean {
  if (/^(?:true|false|null|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)$/i.test(text.trim())) return false;
  return !!text.trim() && !/^(?:[{"\[]|```)|"rule"\s*:/.test(text.trim());
}

async function draftOne(c: Candidate, deps: DraftDeps): Promise<Learning | null> {
  let text = (await deps.complete(packet(c, deps))).trim();
  const suggested = {
    source: 'suggested' as const, candidateId: c.id,
    evidence: c.evidence.map(({ taskId, eventId }) => ({ taskId, eventId })),
  };
  if (!prose(text)) {
    if (!deps.readRule) return null;
    let raw;
    try {
      raw = JSON.parse(text);
    } catch {
      return null;
    }
    const { reason, fix } = raw?.rule ?? {};
    if (typeof reason !== 'string' || typeof fix !== 'string' || !prose(reason) || !prose(fix)) return null;
    const input = { ...suggested, insight: redactSecrets(reason) };
    const result = await deps.readRule({ ...raw, rule: { ...raw.rule, mode: 'warn' } }, input);
    if (result !== 'invalid') return result;
    text = reason + ' ' + fix;
  }
  const insight = redactSecrets(text).replace(/\s+/g, ' ').slice(0, MAX_DRAFT);
  return proposeLearning(deps.root, {
    ...suggested, insight, role: c.role || undefined, files: c.area ? [c.area] : undefined,
  });
}

/** Drafts one learning per lesson-routed candidate over the threshold; marks them drafted. */
export async function draftLessons(store: CandidateStore, deps: DraftDeps): Promise<CandidateStore> {
  const ids = new Map<string, string>();
  const existing = new Map<string, string>();
  for (const l of listLearnings(deps.root)) {
    const live = l.status === 'proposed' || l.status === 'approved';
    if (live && l.candidateId) existing.set(l.candidateId, l.id);
  }
  for (const c of overThreshold(store)) {
    if (routeCandidate(c, deps.filesOf).route !== 'lesson') continue;
    const known = existing.get(c.id);
    if (known) {
      ids.set(c.id, known);
      continue;
    }
    const lesson = await draftOne(c, deps);
    if (lesson) ids.set(c.id, lesson.id);
  }
  const candidates = store.candidates.map((c) =>
    ids.has(c.id) ? { ...c, status: 'drafted' as const, learningId: ids.get(c.id) } : c);
  return { ...store, candidates };
}
