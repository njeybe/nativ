import fs from 'node:fs';
import path from 'node:path';
import pc from 'picocolors';
import { resolveProjectRoot } from '../modules/state/index.js';
import { escalationNeedsOwner, loadEscalationFile } from '../modules/governance/index.js';
import {
  Tier1Liaison,
  type RiskThreshold,
  type Tier1LiaisonOptions,
  type TriageEvaluation,
  type TriageFailure,
  type HumanDecisionCard,
} from '../core/tier1-liaison.js';
import {
  ESCALATION_ID,
  finalizeTriage,
  recordHumanDecision,
  triageBlocker,
  type HumanDecision,
  type TriagedEscalationRecord,
} from './triage-store.js';

/** The prompt side of triage; the CLI supplies it, the MCP tool never asks. */
export interface LineReader {
  ask(prompt: string): Promise<string | null>;
  close(): void;
}
type Print = (line?: string) => void;
export interface TriageUi {
  createLineReader(input: NodeJS.ReadableStream, output: NodeJS.WritableStream): LineReader;
  askChoice(reader: LineReader, prompt: string, max: number, print: Print): Promise<number | null>;
  askDecision(
    reader: LineReader, card: HumanDecisionCard, print: Print,
  ): Promise<Omit<HumanDecision, 'decidedAt' | 'decidedVia'> | null>;
  printEvaluation(
    print: Print, result: TriageEvaluation, taskId: string | null, unblockedTaskId: string | null,
  ): void;
}

export interface RunTriageOptions {
  all?: boolean;
  apply?: boolean;
  threshold?: string;
  json?: boolean;
  /** Streams, prompt mode and the provider transport are injectable for tests. */
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  interactive?: boolean;
  liaison?: Tier1LiaisonOptions;
}

export interface TriageRunResult {
  escalationId: string;
  evaluation: TriageEvaluation | TriageFailure;
  unblockedTaskId: string | null;
  decision?: HumanDecision;
}

export interface SkippedEscalation {
  escalationId: string;
  stage: string;
  reason: string;
}

function pendingEscalations(root: string): TriagedEscalationRecord[] {
  return loadEscalationFile(root, path.basename(root))
    .escalations
    .filter((e) => e && typeof e.id === 'string' && e.status === 'pending_review'
      && (e.stage ?? 'architect') === 'architect') as TriagedEscalationRecord[];
}

/** Pending escalations triage leaves alone on purpose, each with the reason. */
export function skippedEscalations(root: string): SkippedEscalation[] {
  return loadEscalationFile(root, path.basename(root))
    .escalations
    .filter((e) => e && typeof e.id === 'string' && e.status === 'pending_review'
      && (e.stage ?? 'architect') !== 'architect')
    .map((e) => ({
      escalationId: e.id,
      stage: String(e.stage),
      reason: escalationNeedsOwner(e)
        ? `for the owner: run "nativ triage ${e.id}"`
        : `stage ${e.stage}: the PM settles it first (settle step), not triage`,
    }));
}

export async function runTriage(
  escalationIdArg?: string,
  targetDirArg?: string,
  options: RunTriageOptions = {},
  ui?: TriageUi,
): Promise<TriageRunResult[]> {
  const output = options.output ?? process.stdout;
  const print = (line = '') => {
    output.write(`${line}\n`);
  };
  const fail = (message: string): TriageRunResult[] => {
    if (options.json) print(JSON.stringify({ ok: false, error: message }));
    else print(pc.red(`\nTriage failed: ${message}\n`));
    process.exitCode = 1;
    return [];
  };

  // `nativ triage <dir>` reads naturally, so a lone directory argument is the target, not an id.
  let escalationId = escalationIdArg;
  let targetDir = targetDirArg;
  if (escalationId && !targetDir && !ESCALATION_ID.test(escalationId) && fs.existsSync(escalationId)) {
    targetDir = escalationId;
    escalationId = undefined;
  }
  const root = resolveProjectRoot(targetDir);

  const threshold = options.threshold;
  if (threshold !== undefined && threshold !== 'safe_contracts_only' && threshold !== 'all_non_destructive') {
    return fail("--threshold must be 'safe_contracts_only' or 'all_non_destructive'");
  }
  if (escalationId !== undefined && !ESCALATION_ID.test(escalationId)) {
    return fail(`"${escalationId}" is not an escalation id such as esc-01`);
  }

  const liaison = new Tier1Liaison(root, {
    ...options.liaison,
    config: {
      ...(options.apply !== undefined ? { autoTriageEnabled: Boolean(options.apply) } : {}),
      ...(threshold ? { riskThreshold: threshold as RiskThreshold } : {}),
    },
  });
  const isTty = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const interactive = ui !== undefined && !options.json && (options.interactive ?? isTty);
  const reader = interactive ? ui!.createLineReader(options.input ?? process.stdin, output) : null;

  try {
    const pending = pendingEscalations(root);
    const skipped = options.all || !escalationId ? skippedEscalations(root) : [];
    let targets: string[];
    if (escalationId) {
      targets = [escalationId];
    } else if (options.all) {
      targets = pending.map((e) => e.id);
    } else if (!pending.length) {
      targets = [];
    } else if (reader) {
      print(pc.bold('\nPending escalations'));
      pending.forEach((e, i) => print(`  [${i + 1}] ${pc.cyan(e.id)}  ${pc.dim(e.type)}  ${e.taskId}  ${e.summary}`));
      const prompt = `\nChoose an escalation [1-${pending.length}] (Enter to cancel): `;
      const choice = await ui!.askChoice(reader, prompt, pending.length, print);
      targets = choice === null ? [] : [pending[choice - 1].id];
      if (choice === null) print(pc.dim('No escalation selected.'));
    } else {
      const ids = pending.map((e) => e.id).join(', ');
      return fail(`${pending.length} pending escalation(s): pass an escalation id or --all (${ids})`);
    }

    if (!options.json && !liaison.hasApiKey()) {
      print(pc.dim(
        'No AI provider is available (sign in to Claude Code or set NATIV_GEMINI_API_KEY): '
          + 'using the offline rules engine.',
      ));
    }
    if (!targets.length) {
      if (options.json) print(JSON.stringify({ ok: true, evaluations: [], skipped }));
      else if (!pending.length) print(pc.green('\nNo pending escalations. Nothing to triage.\n'));
      return [];
    }

    const results: TriageRunResult[] = [];
    for (const id of targets) {
      const blocker = triageBlocker(root, id);
      const evaluation: TriageEvaluation | TriageFailure = blocker
        ? { ok: false, escalationId: id, error: blocker }
        : await liaison.evaluate(id);
      if (!evaluation.ok) {
        results.push({ escalationId: id, evaluation, unblockedTaskId: null });
        process.exitCode = 1;
        if (!options.json) print(pc.red(`\n${id}: ${evaluation.error}`));
        continue;
      }
      const { taskId, unblockedTaskId } = await finalizeTriage(root, evaluation);
      const result: TriageRunResult = { escalationId: id, evaluation, unblockedTaskId };
      results.push(result);
      if (options.json) continue;

      ui!.printEvaluation(print, evaluation, taskId, unblockedTaskId);
      // Choices are only asked for one escalation at a time; --all is a report.
      if (reader && evaluation.humanCard && targets.length === 1) {
        const picked = await ui!.askDecision(reader, evaluation.humanCard, print);
        if (!picked) {
          print(pc.dim(`Decision deferred. ${id} stays pending.`));
        } else {
          const decision: HumanDecision = { ...picked, decidedAt: new Date().toISOString(), decidedVia: 'cli' };
          if (recordHumanDecision(root, id, decision)) {
            result.decision = decision;
            print(pc.green(`\nRecorded your choice on ${id}: ${decision.label}.`));
            print(pc.white(
              'Approve or reject it in Studio (Self-Healing tab) or with the architect agent to unblock '
              + `${taskId ?? 'the task'}.`,
            ));
          } else {
            print(pc.red(`\nCould not record the decision: ${id} is no longer in .ai/escalation.json.`));
            process.exitCode = 1;
          }
        }
      }
    }

    if (options.json) {
      const ok = results.every((r) => r.evaluation.ok);
      print(JSON.stringify({ ok, evaluations: results, skipped }));
    } else {
      skipped.forEach((s) => print(pc.yellow(`${s.escalationId}: skipped, ${s.reason}`)));
      const evaluated = results.filter((r) => r.evaluation.ok).map((r) => r.evaluation as TriageEvaluation);
      const safe = evaluated.filter((e) => e.classification === 'AUTO_RESOLVE').length;
      const applied = evaluated.filter((e) => e.autoPatchApplied).length;
      print(pc.dim(
        `\nEvaluated ${evaluated.length}: ${safe} safe (${applied} patched), `
        + `${evaluated.length - safe} need a human.\n`,
      ));
    }
    return results;
  } finally {
    reader?.close();
  }
}
