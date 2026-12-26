import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import path from 'node:path';
import { z } from 'zod';
import { dbStatusJson, dbInspectJson, dbDiffJson } from '../modules/db/index.js';
import type { ReportText } from '../modules/db/index.js';
import { readScorecard, renderScorecardJson } from '../modules/app/index.js';
import { checkContractDrift, driftReportLines, loadContractDriftSettings } from '../modules/guards/index.js';
import { resolveMainRoot } from '../modules/state/index.js';
import { checkInstructionDrift, instructionReportLines } from '../modules/gate/index.js';
import { queueStatusLines, queueStopLines } from '../modules/execution/index.js';
import { captureOutput } from './capture.js';
export { SUBAGENT_TYPES, ESCALATION_TYPES } from '../scanner/types.js';

// Prints report lines on their streams; the capture turns them into the tool text.
function printReport(out: ReportText): void {
  out.lines.forEach((line) => (line.err ? console.error(line.text) : console.log(line.text)));
  if (out.failed) process.exitCode = 1;
}

function printLines(lines: string[]): void {
  lines.forEach((line) => console.log(line));
}

const root = (dir: string): string => resolveMainRoot(path.resolve(dir));

export type ToolContext = {
  targetDir: string;
  registerNativTool: (
    baseName: string,
    meta: { description: string; inputSchema: Record<string, z.ZodTypeAny> },
    handler: (args: any) => Promise<CallToolResult>,
  ) => void;
  chooseCompleteDir: (root: string, taskId: string, requested?: string) => string;
};

export function registerPartTools({ targetDir, registerNativTool }: ToolContext): void {
  registerNativTool(
    'scorecard',
    {
      description: 'Read-only scorecard of first try, scope, cost and quality per role and model.',
      inputSchema: {
        by: z.enum(['role', 'model', 'effort', 'both']).optional().describe('Grouping, default both'),
        milestone: z.string().optional().describe('Only this milestone'),
        since: z.string().optional().describe('Only events from this day, YYYY-MM-DD'),
        task: z.string().optional().describe('One task with every attempt'),
      },
    },
    ({ by, milestone, since, task }) =>
      captureOutput(async () => {
        const out = renderScorecardJson(readScorecard(targetDir, { by, milestone, since, task }));
        out.lines.forEach((line) => (line.err ? console.error(line.text) : console.log(line.text)));
        if (out.failed) process.exitCode = 1;
      }),
  );

  registerNativTool(
    'queue_status',
    {
      description: 'Read-only state of the background queue: milestone, runs, pauses and holds.',
      inputSchema: {},
    },
    () => captureOutput(async () => printLines(queueStatusLines(root(targetDir), { json: true }))),
  );

  registerNativTool(
    'queue_stop',
    {
      description: 'Ask the running queue to stop. There is no start tool: run nativ run --detach.',
      inputSchema: {
        now: z.boolean().optional().describe('Abort the active runs instead of waiting for them'),
      },
    },
    ({ now }) => captureOutput(async () => printLines(queueStopLines(root(targetDir), { now, json: true }))),
  );

  // ─── Database telemetry tools (masked, structure-only) ─────────────────────

  registerNativTool(
    'db_status',
    {
      description: 'Dev/Prod database connection health, engine, latency and table count. URLs are masked; no ' +
        'credentials are returned.',
      inputSchema: {},
    },
    () => captureOutput(async () => printReport(await dbStatusJson(targetDir)), { errorOnExitCode: false }),
  );

  registerNativTool(
    'db_inspect',
    {
      description: 'Introspect live database structure (tables, columns, types, keys, indexes). Structure only; ' +
        'never reads row data.',
      inputSchema: {
        env: z.enum(['dev', 'prod']).optional().describe('Environment to inspect (default dev)'),
        table: z.string().optional().describe('Only return a single table or collection'),
      },
    },
    ({ env, table }) => captureOutput(async () => printReport(await dbInspectJson(targetDir, env ?? 'dev', table))),
  );

  registerNativTool(
    'db_diff',
    {
      description: 'Compute schema drift from the Dev database to .ai/db_schema.json (target "contract", default) ' +
        'or to Prod.',
      inputSchema: {
        target: z.enum(['contract', 'prod']).optional().describe('Comparison target (default contract)'),
      },
    },
    ({ target }) => captureOutput(async () => printReport(await dbDiffJson(targetDir, target ?? 'contract'))),
  );

  registerNativTool(
    'check_instructions',
    {
      description: 'Check other tools\' rule files (.cursor/rules, .github/copilot-instructions.md, .windsurf/rules, '
        + '.clinerules, ...) against AGENTS.md: lines that contradict nativ\'s rules, drifted copies, and files '
        + 'that never point at AGENTS.md. Read-only.',
      inputSchema: {
        json: z.boolean().optional().describe('Return the report as JSON'),
      },
    },
    ({ json }) => captureOutput(async () => {
      const report = checkInstructionDrift(path.resolve(targetDir));
      printLines(json ? [JSON.stringify(report, null, 2)] : instructionReportLines(report));
    }),
  );

  registerNativTool(
    'contract_diff',
    {
      description: 'Compare the code with .ai/api_contracts.json and the ui_specs.md Component Map: routes served but '
        + 'not in the contract, contract routes not served, and Component Map entries missing from the code.',
      inputSchema: {
        only: z.enum(['api', 'ui']).optional().describe('Check only the API or only the UI'),
        files: z.array(z.string()).optional().describe('Report drift only in these files (skips missing routes)'),
        json: z.boolean().optional().describe('Return the report as JSON'),
      },
    },
    ({ only, files, json }) => captureOutput(async () => {
      const dir = path.resolve(targetDir);
      const settings = loadContractDriftSettings(dir);
      const report = checkContractDrift(dir, {
        settings, scope: files?.length ? files : undefined, api: only !== 'ui', ui: only !== 'api',
      });
      printLines(json ? [JSON.stringify(report, null, 2)] : driftReportLines(report, settings));
    }),
  );
}
