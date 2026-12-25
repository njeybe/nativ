import type { CriterionResult } from './evaluate.js';
import { artifactKey } from './journey-artifacts.js';
import type { AcceptanceReport } from './run.js';

const OUTCOME_WIDTH = 7;

function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

const OPEN_WITH_EVIDENCE = ['failed', 'missing'];

/** Path, under the settings root, of the first screenshot of the criterion's checks. */
function screenshotPath(
  report: AcceptanceReport, result: CriterionResult, taskId: string,
): string | null {
  if (!OPEN_WITH_EVIDENCE.includes(result.outcome)) return null;
  for (const name of result.checks) {
    const summary = report.checks.find((c) => c.name === name);
    const shot = summary?.artifacts?.find((a) => a.kind === 'screenshot');
    if (!shot) continue;
    const parts = [taskId, report.at, name].map(artifactKey);
    return ['proof-artifacts', ...parts, shot.file].join('/');
  }
  return null;
}

function lines(result: CriterionResult, idWidth: number, screenshot: string | null): string[] {
  const head = `${result.id.padEnd(idWidth)}  ${result.outcome.padEnd(OUTCOME_WIDTH)}  `;
  const indent = ' '.repeat(idWidth + 2);
  const out = [`${head}${sentence(result.text)}`, `${indent}${result.reason}`];
  if (screenshot) out.push(`${indent}Screenshot: ${screenshot}`);
  if (result.next) out.push(`${indent}Next: ${result.next}`);
  return out;
}

/** The text a worker sees, the same in the CLI, the MCP tools and the runner log; '' for null. */
export function acceptanceText(
  report: AcceptanceReport | null | undefined,
  taskId?: string,
): string {
  if (!report) return '';
  const { required, verified } = report.counts;
  const head = `Acceptance: ${verified} of ${required} required criteria verified`;
  const open = report.results.filter((r) => r.outcome !== 'passed');
  const idWidth = Math.max(0, ...open.map((r) => r.id.length));
  const policy = report.policy?.length ? [`Policy: ${report.policy.join(', ')}`] : [];
  const shot = (r: CriterionResult) => (taskId ? screenshotPath(report, r, taskId) : null);
  return [head, ...policy, ...open.flatMap((r) => lines(r, idWidth, shot(r)))].join('\n');
}

/** The one line for a task that has criteria and no acceptance map. */
export function unmappedNote(criteriaCount: number): string {
  const noun = criteriaCount === 1 ? 'criterion' : 'criteria';
  return `Acceptance: ${criteriaCount} ${noun}, none mapped to a check.`;
}

/** Report text, or the no-map note when the result carries one. */
export function resultAcceptanceText(
  result: { acceptance?: AcceptanceReport | null; acceptanceNote?: string },
  taskId?: string,
): string {
  return acceptanceText(result.acceptance, taskId) || result.acceptanceNote || '';
}
