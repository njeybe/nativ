import type { Scorecard, ScorecardGroup, TaskScore } from '../core/scorecard/types.js';

import { calibration, MIN_RATINGS } from '../modules/governance/index.js';
import { HOTSPOT_LINE_LIMIT, type HotspotReport, type ScoredFile } from '../modules/app/index.js';

type Ratings = Parameters<typeof calibration>[0];
type Judgements = Parameters<typeof calibration>[1];

export interface JudgeAgreement {
  ratings: number;
  pairs: number;
  meanAbsDiff: number | null;
  rankCorrelation: number | null;
  calibrated: boolean;
}

/** Judge-versus-human agreement; null when nothing was judged. */
export function judgeAgreement(ratings: Ratings, judgements: Judgements): JudgeAgreement | null {
  if (!judgements.some((j) => j.status === 'judged')) return null;
  const cal = calibration(ratings, judgements);
  return { ratings: ratings.length, ...cal };
}

const fixed = (n: number | null): string => (n === null ? 'n/a' : n.toFixed(2));

export function agreementLine(a: JudgeAgreement | null): string {
  if (!a) return '';
  if (!a.calibrated) return `judge uncalibrated (${a.ratings} of ${MIN_RATINGS} ratings)`;
  return `judge agreement: ${a.ratings} human ratings, mean difference ` +
    `${fixed(a.meanAbsDiff)}, rank correlation ${fixed(a.rankCorrelation)}`;
}

// A percentage shows only when the group has enough tasks; the count always shows.
function rate(passed: number, of: number, percent: number | null): string {
  if (of === 0) return '-';
  return percent === null ? `${passed} of ${of}` : `${passed} of ${of} (${percent}%)`;
}

// An absent key means not grouped by it; null means not recorded.
function modelName(model: string | null | undefined): string | undefined {
  if (model === undefined) return undefined;
  return model === null ? 'model not recorded' : model;
}

function roleName(role: string | null | undefined): string | undefined {
  if (role === undefined) return undefined;
  return role === null ? 'role not recorded' : role;
}

function groupName(g: ScorecardGroup): string {
  const parts = [roleName(g.key.role), modelName(g.key.model)].filter(Boolean);
  return parts.length ? parts.join(' / ') : 'all';
}

function duration(ms: number): string {
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  return m > 0 ? `${m}m ${total % 60}s` : `${total}s`;
}

function groupTime(g: ScorecardGroup): string {
  const t = g.time;
  if (!t || t.medianWallMs === null || t.medianActiveMs === null) return '  time not measured';
  return `  median wall ${duration(t.medianWallMs)}, active ${duration(t.medianActiveMs)}`;
}

function taskTime(time: TaskScore['time']): string {
  if (!time) return '  time: not measured';
  return `  time: wall ${duration(time.wallMs)}, active ${duration(time.activeMs)}, ` +
    `verify ${duration(time.verifyMs)}, waiting PM ${duration(time.waitPmMs)}, ` +
    `human ${duration(time.waitHumanMs)}`;
}

function groupLines(g: ScorecardGroup): string[] {
  const few = g.fewTasks ? ' (few tasks)' : '';
  const rules = Object.entries(g.violations.byRule).map(([r, n]) => `${r} ${n}`).join(', ');
  const cost = g.costUsd === null ? '' : `, about $${g.costUsd.toFixed(2)} API-equivalent`;
  return [
    `${groupName(g)}: ${g.tasks} tasks${few}`,
    `  first try ${rate(g.firstTry.passed, g.firstTry.of, g.firstTry.percent)}; ` +
      `gate problems ${g.gate}, flakes ${g.flake}, no check ${g.noCheck}`,
    `  tasks with a violation ${g.violations.tasksWithAny}${rules ? ` (${rules})` : ''}`,
    `  fresh tokens ${g.tokens.fresh}, cache reads ${g.tokens.cacheRead}${cost}`,
    `  findings high ${g.findings.high}, medium ${g.findings.medium}, low ${g.findings.low}; ` +
      `fix tasks ${g.fixes}`,
    `  decisions ${g.decisions.made}, undone ${g.decisions.undone}`,
    groupTime(g),
  ];
}

export const NOT_RECORDED_NOTE =
  '"Not recorded" is work finished before nativ logged who did it. ' +
  'It never counts toward a model.';

function notRecordedLines(count: number): string[] {
  return [`Not recorded: ${count} tasks`, `  ${NOT_RECORDED_NOTE}`];
}

export function renderScorecard(card: Scorecard): string {
  const lines = [`Scorecard by ${card.by} (sorted by task count)`];
  if (card.groups.length === 0) lines.push('No tasks with a recorded attempt yet.');
  for (const g of card.groups) lines.push('', ...groupLines(g));
  const missing = card.notRecorded;
  if (missing && missing.count > 0) lines.push('', ...notRecordedLines(missing.count));
  if (card.unattributedViolations > 0) {
    lines.push('', `Unattributed violations: ${card.unattributedViolations}`);
  }
  const hits = card.limits.hitsByDay.map((h) => `${h.day} ${h.hits}`).join(', ');
  if (hits) lines.push('', `Limit hits: ${hits}`);
  for (const item of card.notMeasured) lines.push(`Not measured: ${item}`);
  return lines.join('\n');
}

export function renderTaskScore(t: TaskScore): string {
  const doer = [t.doer.role, t.doer.model].filter(Boolean).join(' / ') || 'unknown';
  const lines = [`Task ${t.taskId} (${t.milestoneId}), doer ${doer}`];
  if (t.attempts.length === 0) lines.push('  no counted attempts');
  t.attempts.forEach((a, i) => lines.push(`  attempt ${i + 1}: ${a.class} at ${a.at}`));
  const rules = Object.entries(t.violations).filter(([, n]) => n > 0);
  lines.push(`  violations: ${rules.map(([r, n]) => `${r} ${n}`).join(', ') || 'none'}`);
  const found = Object.entries(t.findings).map(([k, s]) => `${k} ${s.high + s.medium + s.low}`);
  lines.push(`  findings: ${found.join(', ') || 'none'}`);
  lines.push(taskTime(t.time));
  lines.push(`  fresh tokens ${t.tokens.fresh}, fixed by ${t.fixedBy.length} task(s)`);
  return lines.join('\n');
}

const moduleName = (h: ScoredFile): string => h.module ?? 'no module';

/** The lines of one hotspot: its score, the facts behind each part, and a suggested next step. */
function hotspotLines(h: ScoredFile): string[] {
  const findings = h.findings.high + h.findings.medium + h.findings.low;
  const baselined = Object.entries(h.baselined)
    .filter(([, count]) => count > 0)
    .map(([rule, count]) => `${count} baselined ${rule}`);
  const facts = [
    `${h.taskChanges} task changes`,
    `${findings} findings`,
    ...baselined,
    `${h.lines} lines (limit ${HOTSPOT_LINE_LIMIT})`,
  ];
  return [
    `HOTSPOT  ${moduleName(h)}  ${h.path}   score ${h.score.toFixed(2)}`,
    `  ${facts.join(' · ')}`,
    `  Suggested: nativ plan propose --refactor ${h.path}`,
  ];
}

/** The top hotspots, modules kept together in the order of their best file. */
export function renderHotspots(report: HotspotReport, limit = report.hotspots.length): string {
  const shown = report.hotspots.slice(0, limit);
  if (shown.length === 0) return `No hotspots since ${report.since}.`;
  const modules = [...new Set(shown.map(moduleName))];
  return modules
    .flatMap((name) => shown.filter((h) => moduleName(h) === name).flatMap(hotspotLines))
    .join('\n');
}
