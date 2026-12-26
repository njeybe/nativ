import { businessReport, localTimeZone } from '../../modules/app/index.js';
import { HttpError } from '../../modules/studio/index.js';

/** GET /api/pipeline/report: the business report for a period, read-only. */
export function handleBusinessReport(root: string, params: URLSearchParams) {
  const period = params.get('period');
  if (!period) throw new HttpError(400, 'VALIDATION_ERROR', '"period" is required');
  const timeZone = params.get('timeZone') ?? localTimeZone(); // nativ-allow-fallback: no zone sent, use this machine's
  const milestoneId = params.get('milestone') ?? undefined;
  const report = businessReport(root, { period, milestoneId, now: new Date(), timeZone });
  if ('error' in report) throw new HttpError(400, 'REPORT_REFUSED', report.error);
  return { ok: true, report };
}
