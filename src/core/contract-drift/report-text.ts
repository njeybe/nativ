// Plain-text rendering of a drift report, shared by `nativ contract diff` and the MCP tool.
import type { DriftKind, DriftReport } from './types.js';
import type { ContractDriftSettings } from './settings.js';
import { joinNames, unsupportedReason } from './unread-backends.js';

const SECTIONS: { kinds: DriftKind[]; title: string }[] = [
  { kinds: ['undocumented-route'], title: 'Served but not in the API contract' },
  { kinds: ['missing-route'], title: 'In the API contract but not served' },
  { kinds: ['ui-missing-file', 'ui-missing-component'], title: 'Component Map entries that do not match the code' },
];

/** Never says "No contract drift found." while part of the API was not checked. */
function summaryLine(report: DriftReport, unread: string[]): string {
  if (report.issues.length) return `${report.issues.length} drift issue(s).`;
  if (unread.length) return `No drift found in the checked parts; API drift not checked for ${joinNames(unread)}.`;
  return 'No contract drift found.';
}

export function driftReportLines(report: DriftReport, settings: ContractDriftSettings): string[] {
  const lines: string[] = [];
  const a = report.api;
  const unread = a.notChecked ?? [];
  if (a.checked) {
    lines.push(`API: ${a.codeRoutes} route(s) in code, ${a.contractRoutes} in the contract, ${a.matched} matched`);
  } else if (!unread.length) {
    lines.push(`API: not checked (${a.reason ?? 'skipped'})`);
  }
  if (unread.length) lines.push(`API drift not checked: ${unsupportedReason(unread)}`);
  const u = report.ui;
  lines.push(u.checked
    ? `UI: ${u.components} component(s) in the Component Map`
    : `UI: not checked (${u.reason ?? 'skipped'})`);
  for (const s of SECTIONS) {
    const hits = report.issues.filter((i) => s.kinds.includes(i.kind));
    if (!hits.length) continue;
    lines.push('', `${s.title} (${hits.length}):`, ...hits.map((i) => `  - ${i.message}`));
  }
  lines.push('');
  lines.push(summaryLine(report, unread));
  lines.push(`Gates: contractDrift.mode = ${settings.mode}, contractDrift.missingRoutes = ${settings.missingRoutes}`);
  return lines;
}
