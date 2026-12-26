import path from 'node:path';
import pc from 'picocolors';
import {
  pmDigestSection, loadRatings, loadJudgements, EXPLANATION_KINDS, readExplanation, type ExplanationKind,
} from '../modules/governance/index.js';
import { resolveMainRoot } from '../modules/state/index.js';
import { loadPlan, resolveState, statePath } from '../modules/state/index.js';
import { scoreTasksOf } from '../modules/gate/index.js';
import { loadSettings } from '../modules/settings/index.js';
import {
  readEvents, scoresWithRollup, scorecardTrend, type ScorecardTrend, type Scorecard,
} from '../modules/insights/index.js';
import {
  buildHotspotReport, buildScorecard, businessReport, localTimeZone, renderBusinessReport, routingText,
  type ScorecardOptions, type ScorecardResult,
} from '../modules/app/index.js';
import { loadSubject, subjectKey } from '../modules/execution/index.js';
import { readShadow, renderOwnerShadow } from '../modules/insights/index.js';
import { loadLearnings } from '../modules/learning/index.js';
import { judgeGroups, judgeGroupsText } from '../modules/insights/index.js';
import { lessonEffectRows, renderLessonEffect } from '../modules/insights/index.js';
import {
  renderHotspots, renderScorecard, renderTaskScore, judgeAgreement, agreementLine,
} from './scorecard-render.js';

function fail(message: string): void {
  console.error(pc.red(`✖ ${message}`));
  process.exitCode = 1;
}

export { buildScorecard };
export type { ScorecardOptions, ScorecardResult };

/** The PM section: approval rate, flags and score from the PM's digest decisions. */
export function pmScorecardText(root: string): string {
  return `PM score\n${pmDigestSection(root)}\n${renderOwnerShadow(readShadow(root))}`;
}

const TREND_WINDOW = 5;

/** One trend line: the first-try change, or a note when there are too few tasks. */
export function trendText(trend: ScorecardTrend): string {
  if (trend.fewTasks) return 'too few tasks';
  if (trend.delta === null) return 'no first-try data';
  const sign = trend.delta > 0 ? '+' : '';
  return `first try ${sign}${trend.delta} points vs the 5 before`;
}

/** A trend line per scorecard group. */
export function trendLines(root: string, scorecard: Scorecard): string {
  const plan = loadPlan(statePath(resolveState(root), 'plan'));
  if (!plan) return '';
  const tasks = scoresWithRollup(root, readEvents(root).events, scoreTasksOf(plan));
  const { fewTasks } = loadSettings(root).benchmarks;
  const lines = scorecard.groups.map((g) => {
    const trend = scorecardTrend(tasks, g.key, TREND_WINDOW, fewTasks);
    return `${g.key.role} ${g.key.model}: ${trendText(trend)}`;
  });
  return `Trend\n${lines.join('\n')}`;
}

/** Lesson effect section from the stored delivery records. */
export function lessonEffectText(root: string): string {
  return renderLessonEffect(lessonEffectRows(loadLearnings(root).learnings));
}

/** `nativ scorecard --hotspots`: the files that churn, carry findings, violations or size. */
function runHotspotsCli(root: string, options: ScorecardOptions): void {
  const result = buildHotspotReport(root, { since: options.since, now: new Date() });
  if ('error' in result) return fail(result.error);
  console.log(options.json ? JSON.stringify(result.report, null, 2) : renderHotspots(result.report));
}

function isExplanationKind(kind: string): kind is ExplanationKind {
  return (EXPLANATION_KINDS as readonly string[]).includes(kind);
}

/** The risk of the request's current version; null when no explanation is saved or the request changed since. */
function currentRiskOf(root: string, kind: string, ref: string): string | null {
  if (!isExplanationKind(kind)) return null;
  const subject = loadSubject(root, kind, ref);
  if (!subject) return null;
  const saved = readExplanation(root, subjectKey(subject));
  return saved === null || saved === 'stale' ? null : saved.riskLevel;
}

/** `nativ scorecard --report <period>`: the business report as plain text, or JSON. */
function runReportCli(root: string, period: string, options: ScorecardOptions): void {
  const report = businessReport(root, {
    period,
    milestoneId: options.milestone,
    now: new Date(),
    timeZone: localTimeZone(),
    riskOf: (kind, ref) => currentRiskOf(root, kind, ref),
  });
  if ('error' in report) return fail(report.error);
  console.log(options.json ? JSON.stringify(report, null, 2) : renderBusinessReport(report));
}

/** `nativ scorecard`: first try, scope, cost and quality per role and model. */
export function runScorecard(
  targetDirArg?: string,
  options: ScorecardOptions & { pm?: boolean; hotspots?: boolean; report?: string } = {},
): void {
  const root = resolveMainRoot(path.resolve(targetDirArg || process.cwd()));
  if (options.pm) {
    console.log(pmScorecardText(root));
    return;
  }
  if (options.report) return runReportCli(root, options.report, options);
  if (options.hotspots) return runHotspotsCli(root, options);
  const result = buildScorecard(root, options);
  if ('error' in result) return fail(result.error);
  if ('task' in result) {
    console.log(options.json ? JSON.stringify(result.task, null, 2) : renderTaskScore(result.task));
    return;
  }
  const judgements = loadJudgements(root);
  const agreement = judgeAgreement(loadRatings(root), judgements);
  const judged = judgeGroups(judgements);
  if (options.json) {
    const json = { ...result.scorecard, judgeAgreement: agreement, judgeScores: judged };
    console.log(JSON.stringify(json, null, 2));
    return;
  }
  console.log(renderScorecard(result.scorecard));
  const trend = trendLines(root, result.scorecard);
  if (trend) console.log(`\n${trend}`);
  const scores = judgeGroupsText(judged);
  if (scores) console.log(`\n${scores}`);
  const line = agreementLine(agreement);
  if (line) console.log(`\n${line}`);
  console.log(`\n${lessonEffectText(root)}`);
  console.log(`\n${routingText(root)}`);
}
