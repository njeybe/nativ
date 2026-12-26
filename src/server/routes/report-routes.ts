import {
  BREAKDOWN_PERIODS, breakdownWindow, businessReport, isBreakdownPeriod, isKnownTimeZone, localTimeZone,
  usageBreakdown, type RiskReader,
} from '../../modules/app/index.js';
import {
  EXPLANATION_KINDS, readExplanation, type ExplanationKind,
} from '../../modules/governance/index.js';
import { loadSubject, subjectKey } from '../../modules/execution/index.js';
import { readEvents } from '../../modules/insights/index.js';
import { HttpError } from '../../modules/studio/index.js';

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

/** GET /api/pipeline/report: the business report for a period, read-only. */
export function handleBusinessReport(root: string, params: URLSearchParams) {
  const period = params.get('period');
  if (!period) throw new HttpError(400, 'VALIDATION_ERROR', '"period" is required');
  const timeZone = params.get('timeZone') ?? localTimeZone(); // nativ-allow-fallback: no zone sent, use this machine's
  const milestoneId = params.get('milestone') ?? undefined;
  const riskOf: RiskReader = (kind, ref) => currentRiskOf(root, kind, ref);
  const report = businessReport(root, { period, milestoneId, now: new Date(), timeZone, riskOf });
  if ('error' in report) throw new HttpError(400, 'REPORT_REFUSED', report.error);
  return { ok: true, report };
}

/** GET /api/pipeline/usage/breakdown: tokens and estimated cost by day, model and role, read-only. */
export function handleUsageBreakdown(root: string, params: URLSearchParams) {
  const period = params.get('period');
  if (!isBreakdownPeriod(period)) {
    throw new HttpError(400, 'VALIDATION_ERROR', `period must be one of: ${BREAKDOWN_PERIODS.join(', ')}`);
  }
  const timeZone = params.get('timeZone') ?? localTimeZone(); // nativ-allow-fallback: no zone sent, use this machine's
  if (!isKnownTimeZone(timeZone)) throw new HttpError(400, 'VALIDATION_ERROR', `Unknown time zone: ${timeZone}`);
  const window = breakdownWindow(new Date(), timeZone, period);
  const breakdown = usageBreakdown({ period, window, events: readEvents(root).events, timeZone });
  return { ok: true, breakdown };
}
