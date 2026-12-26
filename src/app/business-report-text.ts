// The business report as plain text, ready to copy into a message or a document.
import { type BusinessReport, type ReportCost } from './business-report.js';

function bullets(items: string[]): string[] {
  return items.length ? items.map((item) => `- ${item}`) : ['- None'];
}

function costLine(cost: ReportCost): string {
  if (cost.usd === null) return 'No cost estimate is available.';
  return `About $${cost.usd.toFixed(2)} across ${cost.pricedRecords} priced records`;
}

/** The report as plain text to copy: title, dates and the sections. */
export function renderBusinessReport(report: BusinessReport): string {
  const q = report.quality;
  return [
    report.title,
    report.from && report.to ? `${report.from} to ${report.to}` : 'No dated work in this period',
    '',
    'Results',
    ...bullets(report.results.map((r) => r.text)),
    '',
    'Quality',
    ...bullets([
      `${q.finished} finished, ${q.passed} passed an independent check, ${q.failed} failed, ${q.unchecked} not checked`,
      `Problems found: ${q.problems.high} high, ${q.problems.medium} medium, ${q.problems.low} low`,
    ]),
    '',
    'Cost',
    ...bullets([costLine(report.cost)]),
    '',
    'Open risks',
    ...bullets(report.openRisks.map((r) => r.text)),
    '',
    'What is missing',
    ...bullets(report.missing),
  ].join('\n');
}
