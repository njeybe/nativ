import type { CriterionResult } from './evaluate.js';
import type { AcceptanceReport } from './run.js';

const OUTCOME_WIDTH = 7;

function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

function lines(result: CriterionResult, idWidth: number): string[] {
  const head = `${result.id.padEnd(idWidth)}  ${result.outcome.padEnd(OUTCOME_WIDTH)}  `;
  const indent = ' '.repeat(idWidth + 2);
  const out = [`${head}${sentence(result.text)}`, `${indent}${result.reason}`];
  if (result.next) out.push(`${indent}Next: ${result.next}`);
  return out;
}

/** The text a worker sees, the same in the CLI, the MCP tools and the runner log; '' for null. */
export function acceptanceText(report: AcceptanceReport | null | undefined): string {
  if (!report) return '';
  const { required, verified } = report.counts;
  const head = `Acceptance: ${verified} of ${required} required criteria verified`;
  const open = report.results.filter((r) => r.outcome !== 'passed');
  const idWidth = Math.max(0, ...open.map((r) => r.id.length));
  const policy = report.policy?.length ? [`Policy: ${report.policy.join(', ')}`] : [];
  return [head, ...policy, ...open.flatMap((r) => lines(r, idWidth))].join('\n');
}

/** The one line for a task that has criteria and no acceptance map. */
export function unmappedNote(criteriaCount: number): string {
  const noun = criteriaCount === 1 ? 'criterion' : 'criteria';
  return `Acceptance: ${criteriaCount} ${noun}, none mapped to a check.`;
}

/** Report text, or the no-map note when the result carries one. */
export function resultAcceptanceText(
  result: { acceptance?: AcceptanceReport | null; acceptanceNote?: string },
): string {
  return acceptanceText(result.acceptance) || result.acceptanceNote || '';
}
