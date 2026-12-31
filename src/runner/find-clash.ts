// Names the merged task that a failed combined check first breaks, by searching the receiving branch's history.
import { type MergeRecord } from '../modules/gate/index.js';
import { execText } from '../modules/state/index.js';

/** Tells whether the agent's branch fails when it is combined with this commit. */
export type Probe = (commit: string) => Promise<boolean>;

export interface ClashSearch {
  /** The project folder: every checkout shares one history, so the git reads run here. */
  root: string;
  /** Where the agent's work started. */
  base: string;
  /** The receiving branch before the merge. */
  target: string;
  /** The merged tasks of the receiving branch, oldest first. */
  merged: MergeRecord[];
  probe: Probe;
  /** The receiving branch's name, or null when its HEAD is detached. */
  branch: string | null;
}

/** Consecutive commits of the receiving branch that the same merged tasks brought in. */
interface Step {
  owners: string[];
  /** The last commit of the run, the one a probe checks. */
  commit: string;
}

/** A merged task with the commits its merge took in. */
interface Taken {
  taskId: string;
  commit: string;
  range: Set<string>;
}

export const ONE_OF = 'one of ';
const OTHER = 'other changes on ';
const REV_LIST_BUFFER = 64 * 1024 * 1024;

function revList(root: string, args: string[]): string[] {
  const out = execText('git', ['rev-list', ...args], { cwd: root, maxBuffer: REV_LIST_BUFFER });
  return out.split('\n').filter(Boolean);
}

const commitSet = (root: string, args: string[]): Set<string> => new Set(revList(root, args));

// Each record reads its range once, so the search costs one git call per record, not per pair.
function withRanges(root: string, merged: MergeRecord[]): Taken[] {
  return merged.map((record) => ({
    taskId: record.taskId,
    commit: record.commit,
    range: commitSet(root, [`${record.target}..${record.commit}`]),
  }));
}

// A merge owns what it took in: its second side. An ordinary commit is owned only by its own record.
function ownersOf(root: string, commit: string, isMerge: boolean, taken: Taken[]): string[] {
  const brought = isMerge ? commitSet(root, [`${commit}^1..${commit}`]) : new Set([commit]);
  return taken
    .filter((t) => t.range.has(commit) || brought.has(t.commit))
    .map((t) => t.taskId);
}

const sameOwners = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((id, i) => id === b[i]);

// Neighbours on the line with the same owners are one step, probed at its last commit.
function stepsOf(line: string[], owners: string[][]): Step[] {
  const steps: Step[] = [];
  for (const [i, commit] of line.entries()) {
    const last = steps.at(-1);
    if (last && sameOwners(last.owners, owners[i])) last.commit = commit;
    else steps.push({ owners: owners[i], commit });
  }
  return steps;
}

// The last step holds target, which already failed; the first step that fails is the answer.
async function firstFailing(steps: Step[], probe: Probe): Promise<Step> {
  let lo = 0;
  let hi = steps.length - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (await probe(steps[mid].commit)) hi = mid;
    else lo = mid + 1;
  }
  return steps[lo];
}

// One owner names the task; tasks that arrived in one merge are listed; no owner is a plain change.
function clashText(owners: string[], branch: string | null): string {
  if (owners.length === 0) return `${OTHER}${branch ?? 'a detached HEAD'}`;
  if (owners.length === 1) return owners[0];
  return `${ONE_OF}${owners.join(', ')}`;
}

/** The merged task ids a clash names: none for other changes, one id, or the ids listed after 'one of'. */
export function clashIds(clash: string): string[] {
  if (clash.startsWith(OTHER)) return [];
  if (clash.startsWith(ONE_OF)) return clash.slice(ONE_OF.length).split(', ');
  return [clash];
}

/** Names what a failed combined check first breaks: a merged task, tasks that arrived together, or other changes. */
export async function findClash(search: ClashSearch): Promise<string> {
  const { root, base, target, merged, probe, branch } = search;
  const range = `${base}..${target}`;
  const line = revList(root, ['--first-parent', '--reverse', range]);
  const merges = commitSet(root, ['--first-parent', '--merges', range]);
  const taken = withRanges(root, merged);
  const owners = line.map((commit) => ownersOf(root, commit, merges.has(commit), taken));
  const steps = stepsOf(line, owners);
  if (steps.length === 0) return clashText([], branch);
  const step = await firstFailing(steps, probe);
  return clashText(step.owners, branch);
}
