import path from 'node:path';
import { Writable } from 'node:stream';
import { z } from 'zod';
import { SUBAGENT_TYPES } from './tools-parts.js';
import { isRefusal, proposePlanChange } from '../core/plan-changes.js';
import { resolveMainRoot, type AcceptanceMap } from '../modules/state/index.js';
import { runReviews, runTriage } from '../modules/execution/index.js';
import {
  proposeLesson, proposeRule, addFinding, reviewProposals, readDigest, renderRefused, FINDING_KINDS, FINDING_SEVERITIES,
  buildEvidence, renderEvidenceMarkdown, renderRiskText, addVerdict, VERDICT_RESULTS,
  checkExplainValue, lessonRequest, planChangeRequest, recordExplanation, withExplanationNote,
} from '../modules/app/index.js';
import type { Rendered } from '../modules/app/index.js';
import { captureOutput } from './capture.js';
import { inboxAgentKey, takeInboxMessages } from './tools.js';
import type { ToolContext } from './tools-parts.js';

/** Prints refused lines on stderr; the capture turns them into the tool text. */
function printRendered(r: Rendered): void {
  r.lines.forEach((line) => (line.err ? console.error(line.text) : console.log(line.text)));
  if (r.failed) process.exitCode = 1;
}

function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

export function registerPlanTools({ targetDir, registerNativTool }: ToolContext): void {
  registerNativTool(
    'triage',
    {
      description: 'Self-heal escalations: evaluate pending escalations (or one), apply sandbox-proven additive ' +
        'contract fixes and unblock their tasks. Returns compact JSON; items classified ' +
        'REQUIRE_HUMAN_DECISION carry a humanCard to present to the human.',
      inputSchema: {
        escalationId: z
          .string()
          .optional()
          .describe('Triage only this escalation, e.g. esc-03; default: every pending one'),
        apply: z.boolean().optional().describe('Write proven safe patches and unblock tasks (default true)'),
      },
    },
    ({ escalationId, apply }) =>
      captureOutput(() =>
        runTriage(escalationId, targetDir, {
          all: !escalationId,
          apply: apply ?? true,
          json: true,
          interactive: false,
          // stdout carries the MCP protocol, so triage output is routed into the captured tool result.
          output: new Writable({
            write(chunk, _encoding, done) {
              console.log(String(chunk).replace(/\n$/, ''));
              done();
            },
          }),
        }),
      ),
  );

  registerNativTool(
    'learn_propose',
    {
      description:
        'Propose a project lesson the contracts do not capture, for later workers. ' +
        'It waits for a human to approve it in a terminal; there is no tool to approve.',
      inputSchema: {
        insight: z.string().min(1).describe('One line: what the next worker must know'),
        details: z.string().optional().describe('Longer explanation'),
        rule: z.record(z.string(), z.unknown()).optional().describe('Project rule with pass and fail examples'),
        role: z.enum(SUBAGENT_TYPES as [string, ...string[]]).optional().describe('Only workers with this role see it'),
        files: z.array(z.string()).optional().describe('Files, dirs or globs; only tasks touching them see it'),
        taskId: z.string().optional().describe('The task where it came up'),
        explain: z.record(z.string(), z.unknown()).optional()
          .describe('Plain explanation for the owner: an explain object with question, yesEffect, noEffect, ...'),
      },
    },
    ({ insight, details, role, files, taskId, rule, explain }) =>
      captureOutput(async () => {
        const checked = checkExplainValue(explain);
        if (checked.error) {
          console.error(checked.error);
          process.exitCode = 1;
          return;
        }
        const res = rule ? await proposeRule({
          dir: targetDir, insight, raw: rule, taskId, proposedBy: process.env.NATIV_ROLE,
        }) : proposeLesson({
          dir: targetDir, insight, details, role, files, taskId, proposedBy: process.env.NATIV_ROLE,
        });
        if (!res.ok) {
          printRendered(renderRefused(res));
          return;
        }
        const root = resolveMainRoot(path.resolve(targetDir));
        const note = recordExplanation(root, lessonRequest(res.learning), checked.explanation);
        printJson(withExplanationNote(res.learning, note));
      }),
  );

  registerNativTool(
    'inbox',
    {
      description: 'Return pending messages from the owner and mark them delivered. Check between steps.',
      inputSchema: {
        agent: z.string().optional().describe('Your agent id; defaults to the current agent'),
      },
    },
    async ({ agent }) => {
      const messages = takeInboxMessages(targetDir, inboxAgentKey(agent), 'mcp');
      const text = messages.length ? messages.join('\n') : 'No new messages from the owner.';
      return { content: [{ type: 'text' as const, text }] };
    },
  );

  registerNativTool(
    'finding_add',
    {
      description: 'File one finding about a defect in completed work. No free text is stored.',
      inputSchema: {
        taskId: z.string().min(1).describe('Task ID the defect belongs to'),
        kind: z.enum(FINDING_KINDS).describe('Kind of finding'),
        severity: z.enum(FINDING_SEVERITIES).describe('Severity'),
        file: z.string().optional().describe('File the finding is about'),
      },
    },
    ({ taskId, kind, severity, file }) =>
      captureOutput(async () => {
        const res = addFinding({ dir: targetDir, taskId, kind, severity, file });
        if (res.ok) console.log(res.id);
        else printRendered(renderRefused(res));
      }),
  );

  registerNativTool(
    'verdict',
    {
      description: 'Record your verdict on a task after verifying it. File each defect with finding_add first; '
        + 'fail is refused until a finding was filed since the task completed. No free text is stored.',
      inputSchema: {
        taskId: z.string().min(1).describe('Task ID you verified'),
        result: z.enum(VERDICT_RESULTS).describe('pass or fail'),
        criterion: z.string().optional().describe('Decide this review criterion of the task instead'),
        note: z.string().optional().describe('A short note with a criterion decision, at most 300 characters'),
      },
    },
    ({ taskId, result, criterion, note }) =>
      captureOutput(async () => {
        const res = addVerdict({ dir: targetDir, taskId, result, criterion, note });
        if (res.ok) console.log(`Verdict ${res.data.result} recorded for [${taskId}]`);
        else printRendered(renderRefused(res));
      }),
  );

  registerNativTool(
    'evidence',
    {
      description: 'Build the PR evidence pack for tasks or milestones: acceptance criteria, gate runs, changed files '
        + 'against targetFiles, contract drift, verifier findings, escalations and cost. Read-only Markdown to paste '
        + 'into a pull request description; nativ never pushes or opens one.',
      inputSchema: {
        ids: z.array(z.string().min(1)).min(1).describe('Task ids or milestone ids'),
        base: z.string().optional().describe('Also compare the branch with this ref, e.g. main'),
        json: z.boolean().optional().describe('Return the pack as JSON'),
      },
    },
    ({ ids, base, json }) =>
      captureOutput(async () => {
        const res = await buildEvidence({ dir: targetDir, ids, base });
        if (!res.ok) printRendered(renderRefused(res));
        else console.log(json ? JSON.stringify(res.pack, null, 2) : renderEvidenceMarkdown(res.pack));
      }),
  );

  registerNativTool(
    'risk',
    {
      description: 'Rank the files of tasks or milestones by risk so review starts with the riskiest: each file gets a '
        + 'score, a level (high, medium, low) and the reasons, all from facts nativ recorded (contract drift, verifier '
        + 'findings, hook denials, out-of-scope changes, skipped or failed gates) and sensitive paths. Read-only.',
      inputSchema: {
        ids: z.array(z.string().min(1)).min(1).describe('Task ids or milestone ids'),
        base: z.string().optional().describe('Rank the whole branch diff against this ref, e.g. main'),
        all: z.boolean().optional().describe('Also list low-risk files'),
        json: z.boolean().optional().describe('Return the ranking as JSON'),
      },
    },
    ({ ids, base, all, json }) =>
      captureOutput(async () => {
        const res = await buildEvidence({ dir: targetDir, ids, base });
        if (!res.ok) printRendered(renderRefused(res));
        else console.log(json ? JSON.stringify(res.pack.risk, null, 2) : renderRiskText(res.pack.risk.files, { all }));
      }),
  );

  registerNativTool(
    'plan_propose',
    {
      description:
        'Propose a change to one task in the plan: dependencies, notes, acceptance map, release a blocked task, ' +
        'or drop it. ' +
        'It waits for a human to approve it in a terminal; there is no tool to approve.',
      inputSchema: {
        taskId: z.string().min(1).describe('The task the change is for'),
        addDependencies: z.array(z.string()).optional().describe('Task ids to add as dependencies'),
        removeDependencies: z.array(z.string()).optional().describe('Task ids to remove from dependencies'),
        addTargetFiles: z.array(z.string()).optional().describe('Files to add to the task targetFiles'),
        notes: z.string().optional().describe('Replaces the task notes'),
        acceptanceMap: z.object({
          checks: z.record(z.string(), z.unknown()),
          criteria: z.record(z.string(), z.unknown()),
        }).optional().describe('Replaces the whole acceptance map; one that loosens it waits for the owner'),
        release: z.boolean().optional().describe('Move a blocked task back to pending'),
        drop: z.boolean().optional().describe('Drop the task; excludes every other change'),
        replacedBy: z.string().optional().describe('With drop: the task that replaces it'),
        reason: z.string().min(1).max(500).describe('Why the change is needed'),
        fromTask: z.string().optional().describe('The task where it came up'),
        explain: z.record(z.string(), z.unknown()).optional()
          .describe('Plain explanation for the owner: an explain object with question, yesEffect, noEffect, ...'),
      },
    },
    async (args) => {
      const { drop, replacedBy, reason, acceptanceMap, explain, ...rest } = args;
      const checked = checkExplainValue(explain);
      if (checked.error) return { content: [{ type: 'text' as const, text: checked.error }], isError: true };
      const result = proposePlanChange(targetDir, {
        ...rest,
        acceptanceMap: acceptanceMap as AcceptanceMap | undefined,
        reason,
        ...(drop ? { drop: { reason, replacedBy } } : {}),
      });
      if (isRefusal(result)) {
        return { content: [{ type: 'text' as const, text: result.message }], isError: true };
      }
      const root = resolveMainRoot(path.resolve(targetDir));
      const note = recordExplanation(root, planChangeRequest(result), checked.explanation);
      const text = JSON.stringify(withExplanationNote(result, note), null, 2);
      return { content: [{ type: 'text' as const, text }] };
    },
  );

  registerNativTool(
    'review',
    {
      description:
        'Run agent reviews of pending proposals. The reviewer decides; the caller cannot pick a verdict.',
      inputSchema: {
        ids: z.array(z.string()).optional().describe('Proposal ids to review'),
        kind: z.enum(['lesson', 'plan_change', 'style', 'escalation']).optional(),
        max: z.number().int().min(1).optional().describe('Most proposals in one run'),
        dryRun: z.boolean().optional().describe('Show what would be reviewed'),
      },
    },
    (args) => captureOutput(async () => {
      const log = (m: string) => console.error(`  ${m}`);
      const res = await reviewProposals({
        root: resolveMainRoot(path.resolve(targetDir)),
        ids: args.ids, kind: args.kind, max: args.max, dryRun: args.dryRun, log,
      }, runReviews);
      if (res.ok) printJson(res.outcomes);
      else printRendered(renderRefused(res));
    }),
  );

  registerNativTool(
    'digest',
    {
      description: 'Read the review digest: what agent reviews decided. Read-only; undo is for a person.',
      inputSchema: {
        unread: z.boolean().optional().describe('Only unread entries'),
        kind: z.string().optional().describe('Only this kind'),
      },
    },
    (args) => captureOutput(async () => {
      const res = readDigest(resolveMainRoot(path.resolve(targetDir)), args);
      if (res.ok) printJson({ entries: res.entries, unread: res.unread });
      else printRendered(renderRefused(res));
    }),
  );
}
