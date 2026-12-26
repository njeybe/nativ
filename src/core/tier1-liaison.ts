/**
 * nativ · Tier 1 AI Strategist Liaison (provider-agnostic, Claude by default)
 *
 * Classifies escalations (AUTO_RESOLVE vs REQUIRE_HUMAN_DECISION) via the provider chain in
 * src/providers/, falling back to the deterministic rules engine when no provider answers.
 */

import { resolveState, statePath, type StateName } from '../modules/state/index.js';
import { settingsWrite } from '../modules/settings/index.js';
import fs from 'node:fs';
import path from 'node:path';
import { escalationPath, loadEscalationFile } from '../governor/store.js';
import { applySelfHealingProposal } from '../governor/index.js';
import { notifyHuman } from './notify.js';
import { humanOnlyRelease } from './attempts.js';
import { redactSecrets } from './redact.js';
import { loadSettings } from './settings/load.js';
import { childOf } from './review/undo.js';
import { appendDigest } from './review-digest.js';
import type { Decider } from './decider.js';
import { secretsToRedact } from './redact-keys.js';
import type { CandidatePatch, SelfHealingEscalationRecord, SelfHealingProposal } from '../governor/circuit-breaker.js';
import {
  completeWithChain,
  resolveGeminiApiKey as resolveGeminiKey,
  loadProviderConfig,
  resolveProviderChain,
  type ProviderConfig,
  type ProviderDeps,
  type ProviderId,
} from '../providers/index.js';

export type RiskThreshold = 'safe_contracts_only' | 'all_non_destructive';
export type TriageClassification = 'AUTO_RESOLVE' | 'REQUIRE_HUMAN_DECISION';
export type TriageSource = 'claude' | 'gemini' | 'sandbox' | 'deterministic';

export interface TriageOption {
  id: string;
  label: string;
  outcome: string;
  description?: string;
  recommended?: boolean;
}

export interface HumanDecisionCard {
  symptom: string;
  rootCause: string;
  blastRadius: string;
  options: TriageOption[];
}

export interface TriageResolution {
  summary: string;
  patch: CandidatePatch;
  proof: { passed: boolean };
  proposalId?: string;
}

export interface TriageEvaluation {
  ok: true;
  /** True when the provider said human but no owner signal held, so review decides. */
  providerSaidHuman?: boolean;
  escalationId: string;
  taskId: string;
  /** Provider that answered (`claude-cli`, `gemini`), or `deterministic` when none did. */
  provider: string;
  model: string;
  source: TriageSource;
  latencyMs: number;
  classification: TriageClassification;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  reasoning: string;
  autoPatchApplied: boolean;
  guardrails: string[];
  unblockedTaskId: string | null;
  resolution?: TriageResolution;
  humanCard?: HumanDecisionCard;
}

export interface TriageFailure {
  ok: false;
  escalationId: string;
  error: string;
  code?: string;
}

export interface TriageConfig {
  autoTriageEnabled: boolean;
  riskThreshold: RiskThreshold;
  model: string;
}

export interface Tier1LiaisonOptions {
  /** Pins the model; unset uses roles.triage.model, and none means the provider's own default. */
  model?: string;
  /** Legacy Gemini key override: implies the Gemini provider unless `provider` says otherwise. */
  apiKey?: string;
  /** Provider id(s) to use instead of the configured chain. */
  provider?: ProviderId | ProviderId[];
  /** Inline provider config instead of the project config file. */
  providerConfig?: ProviderConfig;
  /** Injectable spawn, fetch, SDK client and clock for tests. */
  deps?: ProviderDeps;
  config?: {
    autoTriageEnabled?: boolean;
    riskThreshold?: RiskThreshold;
  };
  mockEvaluation?: TriageEvaluation;
}

export interface TriageStatusResponse {
  ok: true;
  /** Provider a call would use right now, or `deterministic` when none is available. */
  provider: string;
  model: string;
  autoTriageEnabled: boolean;
  /** Which changes auto-triage may apply: safe contract additions only, or any non-destructive change. */
  riskThreshold: RiskThreshold;
  hasApiKey: boolean;
  stats: {
    totalEvaluated: number;
    autoResolved: number;
    escalatedToHuman: number;
  };
}

/** A stalled provider aborts here and the chain moves on, so triage never hangs on one vendor. */
const TRIAGE_TIMEOUT_MS = 20_000;

/** Owner signals checked in code; a provider verdict of human stands only with one of them. */
function hasOwnerSignal(root: string, taskId: string, record: SelfHealingEscalationRecord): boolean {
  if (record.type === 'missing_credential') return true;
  if (humanOnlyRelease(root, taskId)) return true;
  const proposal = record.proposedPatch;
  if (proposal?.kind !== 'contract_patch') return false;
  const patch = proposal.candidate;
  return patch.target === 'db_schema' && patch.operation !== 'ADD';
}

const TRIAGE_SYSTEM =
  'You are Tier 1 Macro-Architect in a 3-Tier Multi-Agent Software Development Pipeline. Respond with strictly valid JSON only.';

/**
 * Resolves the Google/Gemini API key from .env files or process.env.
 * Zero-credential air-gap: the returned key is never stored in contracts or responses.
 */
export function resolveGeminiApiKey(root: string = process.cwd()): string | null {
  return resolveGeminiKey(root);
}

export function hasGeminiApiKey(root: string = process.cwd()): boolean {
  return resolveGeminiApiKey(root) !== null;
}

export { redactSecrets };

interface ContractRead {
  value?: unknown;
  error?: string;
}

/** Reads the live contract value at a patch path; value is undefined only when the path is absent. */
function readContractValue(root: string, candidate: CandidatePatch): ContractRead {
  const name = candidate.target === 'db_schema' ? 'dbSchema' : 'apiContracts';
  try {
    let node: unknown = JSON.parse(fs.readFileSync(statePath(resolveState(root), name), 'utf8'));
    for (const key of candidate.path.split('.')) node = childOf(node, key);
    return { value: node };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

function digestAutoPatch(
  root: string,
  escalationId: string,
  taskId: string,
  candidate: CandidatePatch,
  before: ContractRead,
  applied: ContractRead,
  decider: Decider,
): void {
  const entry: Record<string, unknown> = { target: candidate.target, path: candidate.path };
  entry.op = candidate.operation;
  if (before.value !== undefined) entry.value = before.value;
  if (applied.value !== undefined) entry.applied = applied.value;
  const readError = before.error ?? applied.error;
  const note = readError ? ` (undo unavailable: contract read failed: ${readError})` : '';
  appendDigest(root, {
    kind: 'escalation',
    ref: escalationId,
    taskId,
    summary: `Auto-applied ${candidate.operation} ${candidate.path}: ${candidate.reason}${note}`,
    decision: 'applied',
    decider,
    ...(readError ? {} : { undo: { before: entry } }),
  });
}

interface ContractSet {
  context?: string;
  masterPlan?: Record<string, unknown>;
  dbSchema?: Record<string, unknown>;
  apiContracts?: Record<string, unknown>;
  uiSpecs?: string;
}

function loadContracts(root: string): ContractSet {
  const read = (name: StateName): string | null => {
    const p = statePath(resolveState(root), name);
    try {
      return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
    } catch {
      return null;
    }
  };

  const readJson = (name: StateName): Record<string, unknown> | undefined => {
    const raw = read(name);
    if (!raw) return undefined;
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return undefined;
    }
  };

  return {
    context: read('context') ?? undefined,
    masterPlan: readJson('plan'),
    dbSchema: readJson('dbSchema'),
    apiContracts: readJson('apiContracts'),
    uiSpecs: read('uiSpecs') ?? undefined,
  };
}

interface NativConfigFile {
  triage?: {
    autoTriageEnabled?: boolean;
    riskThreshold?: RiskThreshold;
    model?: string;
  };
  [key: string]: unknown;
}

export function loadTriageConfig(root: string): Partial<TriageConfig> {
  const configFile = statePath(resolveState(root), 'config');
  try {
    if (!fs.existsSync(configFile)) return {};
    const parsed = JSON.parse(fs.readFileSync(configFile, 'utf8')) as NativConfigFile;
    if (parsed && typeof parsed === 'object' && parsed.triage) {
      const res: Partial<TriageConfig> = {};
      if (typeof parsed.triage.autoTriageEnabled === 'boolean') {
        res.autoTriageEnabled = parsed.triage.autoTriageEnabled;
      }
      if (parsed.triage.riskThreshold === 'safe_contracts_only' || parsed.triage.riskThreshold === 'all_non_destructive') {
        res.riskThreshold = parsed.triage.riskThreshold;
      }
      if (typeof parsed.triage.model === 'string' && parsed.triage.model.trim()) {
        res.model = parsed.triage.model.trim();
      }
      return res;
    }
  } catch {
    // Ignore corrupt or unreadable config file
  }
  return {};
}

/** Merges triage settings into the project config under its lock. Throws when the file cannot be written. */
export function saveTriageConfig(root: string, update: Partial<TriageConfig>): void {
  settingsWrite.mutateProjectConfig(root, (config) => {
    const triage = config.triage && typeof config.triage === 'object' ? (config.triage as Record<string, unknown>) : {};
    if (typeof update.autoTriageEnabled === 'boolean') triage.autoTriageEnabled = update.autoTriageEnabled;
    if (update.riskThreshold) triage.riskThreshold = update.riskThreshold;
    if (update.model) triage.model = update.model;
    config.triage = triage;
  });
}

/**
 * Tier 1 AI Strategist Liaison instance managing escalation evaluation,
 * auto-patch application, and configuration.
 */
export class Tier1Liaison {
  private config: TriageConfig;
  private stats = {
    totalEvaluated: 0,
    autoResolved: 0,
    escalatedToHuman: 0,
  };

  constructor(
    private readonly root: string,
    private readonly options: Tier1LiaisonOptions = {},
  ) {
    const saved = loadTriageConfig(root);
    this.config = {
      // Off by default: even a fix classified as safe waits for confirmation unless auto-triage is enabled.
      autoTriageEnabled: options.config?.autoTriageEnabled ?? saved.autoTriageEnabled ?? false,
      riskThreshold: options.config?.riskThreshold ?? saved.riskThreshold ?? 'safe_contracts_only',
      model: options.model ?? saved.model ?? loadSettings(root).roles.triage.model ?? '',
    };
  }

  /** Provider options after the legacy `apiKey` and `model` hints are folded in. */
  private providerOptions() {
    const { apiKey } = this.options;
    let provider = this.options.provider;
    if (!provider && apiKey) provider = 'gemini-api';

    const deps: ProviderDeps | undefined = apiKey
      ? { ...this.options.deps, env: this.legacyKeyEnv(apiKey) }
      : this.options.deps;
    return { provider, deps, config: this.triageConfig() };
  }

  // The legacy key hint is passed under nativ's own name.
  private legacyKeyEnv(apiKey: string) {
    const base = this.options.deps?.env ?? process.env;
    return { ...base, NATIV_GEMINI_API_KEY: apiKey };
  }

  /** Provider config whose triage entry comes from roles.triage.provider unless one is set. */
  private triageConfig(): ProviderConfig {
    const config = this.options.providerConfig ?? loadProviderConfig(this.root);
    const triage = config.providers?.triage ?? loadSettings(this.root).roles.triage.provider;
    return { ...config, providers: { ...config.providers, triage } };
  }

  /** Providers that could answer right now, in order. Empty means the deterministic engine handles it. */
  private activeChain() {
    return resolveProviderChain('triage', this.root, this.providerOptions());
  }

  hasApiKey(): boolean {
    return this.activeChain().length > 0;
  }

  getStatus(): TriageStatusResponse {
    const active = this.activeChain()[0];
    return {
      ok: true,
      provider: active?.id ?? 'deterministic',
      model: this.config.model,
      autoTriageEnabled: this.config.autoTriageEnabled,
      riskThreshold: this.config.riskThreshold,
      hasApiKey: active !== undefined,
      stats: { ...this.stats },
    };
  }

  updateConfig(body: Record<string, unknown>): { ok: true; config: TriageConfig } | { ok: false; error: string } {
    if (typeof body.autoTriageEnabled === 'boolean') {
      this.config.autoTriageEnabled = body.autoTriageEnabled;
    }
    if (body.riskThreshold === 'safe_contracts_only' || body.riskThreshold === 'all_non_destructive') {
      this.config.riskThreshold = body.riskThreshold;
    }
    if (typeof body.model === 'string' && body.model.trim()) {
      this.config.model = body.model.trim();
    }
    try {
      saveTriageConfig(this.root, this.config);
    } catch (err) {
      return { ok: false, error: `Could not save .nativ/config.json: ${err instanceof Error ? err.message : String(err)}` };
    }
    return { ok: true, config: { ...this.config } };
  }

  async evaluate(escalationId: string): Promise<TriageEvaluation | TriageFailure> {
    const startTime = Date.now();
    const escalationFile = escalationPath(this.root);
    if (!fs.existsSync(escalationFile)) {
      return { ok: false, escalationId, error: 'ESCALATION_FILE_NOT_FOUND' };
    }

    let record: SelfHealingEscalationRecord | null = null;
    try {
      const data = loadEscalationFile(this.root, path.basename(this.root));
      record = data.escalations.find((e) => e?.id === escalationId) ?? null;
    } catch (err) {
      return { ok: false, escalationId, error: `Could not read escalation file: ${String(err)}` };
    }

    if (!record) {
      return { ok: false, escalationId, error: `Escalation "${escalationId}" was not found.` };
    }

    const taskId = record.taskId || 'unknown';
    const details = `${record.summary || ''} ${record.details || ''}`;
    const isDestructive = /drop\s+table|drop\s+column|delete|truncate|destructive/i.test(details);
    const isDrift = /schema\s+drift|contract\s+mismatch|unknown\s+property|api\s+contracts|syntax/i.test(details);

    let classification: TriageClassification = isDestructive ? 'REQUIRE_HUMAN_DECISION' : 'AUTO_RESOLVE';
    let riskLevel: 'low' | 'medium' | 'high' | 'critical' = isDestructive ? 'high' : isDrift ? 'low' : 'medium';
    let reasoning = isDestructive
      ? 'Destructive operation detected. Paused for human authorization under zero-data-loss guardrails.'
      : 'Contract alignment evaluated. Safe additive resolution approved.';
    let humanCard: HumanDecisionCard | undefined;
    let providerSaidHuman = false;
    const ownerSignal = isDestructive || hasOwnerSignal(this.root, taskId, record);
    let source: TriageSource = 'deterministic';
    let provider = 'deterministic';
    let model = this.config.model;

    // 1. If any provider is reachable, ask it for a contextual evaluation; otherwise keep the deterministic verdict.
    const providerOptions = this.providerOptions();
    if (resolveProviderChain('triage', this.root, providerOptions).length === 0) {
      reasoning += ` Triage provider ${providerOptions.provider ?? providerOptions.config.providers?.triage} is unavailable; check roles.triage.provider in settings.`;
    } else {
      try {
        const contracts = loadContracts(this.root);
        // Everything below leaves the machine: mask credentials (and every provider key) first.
        const env = providerOptions.deps?.env ?? process.env;
        const secrets = secretsToRedact(this.root, { env });
        const masked = (value: unknown) => redactSecrets(JSON.stringify(value, null, 2), secrets);
        const prompt = `An autonomous agent escalated an issue:
${masked(record)}

SPECIFICATION CONTRACTS:
- API Contracts: ${masked(contracts.apiContracts || {})}
- Database Schema: ${masked(contracts.dbSchema || {})}

Owner policy: answer REQUIRE_HUMAN_DECISION only for a destructive data change, a missing credential,
a task blocked after repeated failed checks, or a non-additive database schema change. A scope gap, such as
a file missing from the task's target files, is for architect review: answer AUTO_RESOLVE.

Respond with strictly valid JSON:
{
  "classification": "AUTO_RESOLVE" | "REQUIRE_HUMAN_DECISION",
  "riskLevel": "low" | "medium" | "high" | "critical",
  "reasoning": "...",
  "humanCard": {
    "symptom": "Plain English user experience symptom",
    "rootCause": "Plain English root cause",
    "blastRadius": "What is affected vs safe",
    "options": [
      { "id": "opt-a", "label": "Option A (Recommended)", "outcome": "...", "recommended": true },
      { "id": "opt-b", "label": "Option B", "outcome": "...", "recommended": false }
    ]
  }
}`;

        // Providers are tried in order; a rate limit puts one on cooldown and the next takes over.
        const answer = await completeWithChain(
          'triage',
          this.root,
          { system: TRIAGE_SYSTEM, prompt, json: true, timeoutMs: TRIAGE_TIMEOUT_MS, model: this.config.model || undefined },
          providerOptions,
        );
        const parsed = JSON.parse(answer.text) as {
          classification?: TriageClassification;
          riskLevel?: 'low' | 'medium' | 'high' | 'critical';
          reasoning?: string;
          humanCard?: HumanDecisionCard;
        };
        if (parsed.classification) classification = parsed.classification;
        if (classification === 'REQUIRE_HUMAN_DECISION' && !ownerSignal) {
          classification = 'AUTO_RESOLVE';
          providerSaidHuman = true;
        }
        if (parsed.riskLevel) riskLevel = parsed.riskLevel;
        if (parsed.reasoning) reasoning = parsed.reasoning;
        if (parsed.humanCard && !providerSaidHuman) humanCard = parsed.humanCard;
        provider = answer.provider;
        model = answer.model;
        source = answer.provider.startsWith('gemini') ? 'gemini' : 'claude';
      } catch {
        // Every provider failed or the reply was not JSON: keep the deterministic evaluation
      }
    }

    if (classification === 'REQUIRE_HUMAN_DECISION' && !humanCard) {
      humanCard = {
        symptom: isDestructive
          ? 'An automated database migration paused to prevent removing active customer data.'
          : 'The autonomous runner encountered an architectural divergence and paused for decision.',
        rootCause: isDestructive
          ? 'The requested operation drops an existing table or column that may contain active user records.'
          : 'A contract specification requires human clarification before the builder can proceed safely.',
        blastRadius: 'All existing data and previously completed milestones remain completely intact.',
        options: [
          {
            id: 'opt-safe',
            label: 'Option A (Recommended): Safe Archive Column',
            outcome: 'Rename the affected entity instead of permanently dropping it, keeping all user data safe.',
            recommended: true,
          },
          {
            id: 'opt-drop',
            label: 'Option B: Confirm Permanent Drop',
            outcome: 'Verify that this legacy entity is obsolete and proceed with the deletion.',
            recommended: false,
          },
        ],
      };
    }

    // Check if there is an isolated sandbox proposal available
    let resolution: TriageResolution | undefined;
    let autoPatchApplied = false;
    let unblockedTaskId: string | null = null;

    if (record.proposedPatch) {
      const patch = record.proposedPatch.kind === 'contract_patch' ? record.proposedPatch.candidate : (record.proposedPatch as unknown as CandidatePatch);
      resolution = {
        summary: record.proposedPatch.strategy || 'Self-healing proposal',
        patch,
        proof: { passed: Boolean(record.proposedPatch.verificationProof?.passed) },
        proposalId: record.proposedPatch.proposalId,
      };

      // Auto-apply if autoTriageEnabled and classification is AUTO_RESOLVE
      if (this.config.autoTriageEnabled && classification === 'AUTO_RESOLVE') {
        const before = readContractValue(this.root, patch);
        const app = applySelfHealingProposal(this.root, taskId, record.proposedPatch);
        if (app.applied) {
          autoPatchApplied = true;
          unblockedTaskId = taskId;
          const decider: Decider = source === 'deterministic'
            ? { kind: 'rule', rule: 'TIER1_AUTO_RESOLVED' }
            : { kind: 'agent', role: 'triage', provider, model };
          const applied = readContractValue(this.root, patch);
          digestAutoPatch(this.root, escalationId, taskId, patch, before, applied, decider);
        }
      }
    }

    this.stats.totalEvaluated++;
    if (autoPatchApplied) this.stats.autoResolved++;
    else if (classification === 'REQUIRE_HUMAN_DECISION') this.stats.escalatedToHuman++;

    if (classification === 'REQUIRE_HUMAN_DECISION' && !autoPatchApplied) {
      await notifyHuman(this.root, {
        event: 'human_decision',
        taskId,
        escalationId,
        summary: record.summary || 'A decision is needed',
        ...(humanCard ? { question: humanCard.symptom, options: humanCard.options.map((o) => o.label) } : {}),
      }).catch(() => {});
    }

    const latencyMs = Date.now() - startTime;

    return {
      ok: true,
      escalationId,
      taskId,
      provider,
      model,
      source,
      latencyMs,
      classification,
      riskLevel,
      reasoning,
      autoPatchApplied,
      ...(providerSaidHuman ? { providerSaidHuman } : {}),
      guardrails: [
        'Zero-credential air-gap enforced',
        'Human confirmation required for destructive operations',
      ],
      unblockedTaskId,
      resolution,
      humanCard: classification === 'REQUIRE_HUMAN_DECISION' ? humanCard : undefined,
    };
  }
}

/**
 * Functional wrapper matching evaluateEscalation interface.
 */
export async function evaluateEscalation(
  root: string,
  escalationId: string,
  options: Tier1LiaisonOptions = {},
): Promise<TriageEvaluation | TriageFailure> {
  const liaison = new Tier1Liaison(root, options);
  return liaison.evaluate(escalationId);
}
