import path from 'node:path';
import { settingsWrite } from '../modules/settings/index.js';
import { readProviderState, updateProviderState } from './access.js';
import { cooldownMsFor } from '../runner/limit.js';
import { resolveMainRoot } from '../core/root-resolver.js';
import { loadSettings } from '../core/settings/load.js';
import { parseSettings, type RoleSetting } from '../core/settings/schema.js';
import { createClaudeCliProvider } from './claude-cli.js';
import { createClaudeApiProvider } from './claude-api.js';
import { createAntigravityCliProvider } from './antigravity-cli.js';
import { createCodexCliProvider } from './codex-cli.js';
import { createGeminiApiProvider } from './gemini.js';
import { createGeminiCliProvider } from './gemini-cli.js';
import { createOpenAiApiProvider } from './openai-api.js';
import {
  ProviderError,
  type CompleteRequest,
  type Provider,
  type ProviderDeps,
  type CurrentProviderId,
  type ProviderId,
  type ProviderRole,
  normalizeProviderId,
} from './types.js';

/** The settings default for every role's provider (core/settings/schema). */
const DEFAULT_ROLE_PROVIDER: CurrentProviderId = 'claude-cli';


export interface ProviderConfig {
  /** Legacy per-role provider ids (read by settings); here only providers.fallback is read. */
  providers?: Partial<Record<ProviderRole, string | string[]>> & { fallback?: string | string[] };
  /** Legacy per-provider model override; settings turns it into roles.<role>.model. */
  models?: Record<string, string>;
  roles?: Partial<Record<ProviderRole, Partial<RoleSetting>>>;
}

/** A request that may carry the role's reasoning effort (codex-cli and antigravity-cli type it the same way). */
export type ChainRequest = CompleteRequest & { effort?: string };

export interface RegistryOptions {
  /** Explicit provider id(s); wins over config and the default chain. */
  provider?: string | string[];
  deps?: ProviderDeps;
  /** Inline config, used instead of reading .nativ/config.json (tests, programmatic callers). */
  config?: ProviderConfig;
}

export interface ChainResult {
  provider: ProviderId;
  model: string;
  text: string;
}

export function createProviders(deps: ProviderDeps = {}): Record<ProviderId, Provider> {
  return {
    'claude-cli': createClaudeCliProvider(deps),
    'claude-api': createClaudeApiProvider(deps),
    'codex-cli': createCodexCliProvider(deps),
    'openai-api': createOpenAiApiProvider(deps),
    'gemini-cli': createGeminiCliProvider(deps),
    'gemini-api': createGeminiApiProvider(deps),
    'antigravity-cli': createAntigravityCliProvider(deps),
  } as Record<ProviderId, Provider>;
}

function toIds(value: unknown): CurrentProviderId[] {
  const list = Array.isArray(value) ? value : value === undefined ? [] : [value];
  const ids = list.map(normalizeProviderId).filter((id): id is CurrentProviderId => id !== null);
  return [...new Set(ids)];
}

/** An adapter is stored under its own id; the Gemini API one still uses the legacy key. */
function findProvider(all: Partial<Record<ProviderId, Provider>>, id: CurrentProviderId): Provider | undefined {
  return all[id] ?? (id === 'gemini-api' ? all.gemini : undefined);
}

export function loadProviderConfig(root: string): ProviderConfig {
  return (settingsWrite.readProjectConfig(root) ?? {}) as ProviderConfig;
}

// ─── Cooldown: a provider that reported a limit is skipped until its reset ─────────────────────────

type CooldownState = Partial<Record<ProviderId, number>>;

function readCooldowns(root: string): CooldownState {
  const until = readProviderState(root).cooldownUntil;
  return until && typeof until === 'object' ? { ...(until as CooldownState) } : {};
}

function writeCooldowns(root: string, cooldownUntil: CooldownState): void {
  try {
    updateProviderState(root, (state) => {
      state.cooldownUntil = cooldownUntil;
    });
  } catch {
    // Cooldown is an optimisation; failing to persist it must never fail the call.
  }
}

export function setProviderCooldown(root: string, id: ProviderId, waitMs: number, now: number = Date.now()): void {
  const state = readCooldowns(root);
  state[id] = now + waitMs;
  writeCooldowns(root, state);
}

/** Milliseconds left on a provider's cooldown, or 0. Expired entries are pruned. */
export function providerCooldownRemaining(root: string, id: ProviderId, now: number = Date.now()): number {
  const state = readCooldowns(root);
  const until = state[id];
  if (typeof until !== 'number') return 0;
  if (until <= now) {
    delete state[id];
    writeCooldowns(root, state);
    return 0;
  }
  return until - now;
}

// ─── Resolution ────────────────────────────────────────────────────────────────────────────────────

function roleSetting(role: ProviderRole, root: string, options: RegistryOptions): RoleSetting {
  const settings = options.config ? parseSettings(options.config) : loadSettings(root);
  return settings.roles[role];
}

/** An old providers.<role> list still orders the chain unless roles.<role>.provider is set. */
function legacyProviderList(role: ProviderRole, config: ProviderConfig): string[] | undefined {
  const list = config.providers?.[role];
  if (!Array.isArray(list) || config.roles?.[role]?.provider !== undefined) return undefined;
  return list;
}

/** Explicit ids win; else the role's provider, then providers.fallback. No fixed list. */
export function orderedIds(role: ProviderRole, root: string, options: RegistryOptions): CurrentProviderId[] {
  const explicit = toIds(options.provider);
  if (explicit.length) return explicit;
  const config = options.config ?? loadProviderConfig(root);
  const primary = toIds(legacyProviderList(role, config) ?? roleSetting(role, root, options).provider);
  const fallback = toIds(config.providers?.fallback);
  if (primary.length) return toIds([...primary, ...fallback]);
  // Providers never switch on their own: only an explicit fallback extends the chain.
  return toIds([DEFAULT_ROLE_PROVIDER, ...fallback]);
}

/**
 * Providers to try for a role, in order: those with credentials that are not cooling down.
 * An explicit or configured provider that is unavailable is skipped, not an error.
 */
export function resolveProviderChain(role: ProviderRole, root: string, options: RegistryOptions = {}): Provider[] {
  const providers = createProviders(options.deps);
  const now = options.deps?.now?.() ?? Date.now();
  return orderedIds(role, root, options)
    .map((id) => findProvider(providers, id))
    .filter((provider): provider is Provider => provider !== undefined)
    .filter((provider) => provider.hasCredentials(root) && providerCooldownRemaining(root, provider.id, now) === 0);
}

export function resolveProvider(role: ProviderRole, root: string, options: RegistryOptions = {}): Provider | null {
  return resolveProviderChain(role, root, options)[0] ?? null;
}

/** A raw error can quote a request header, so only a fixed text leaves the registry. */
function toProviderError(provider: Provider, err: unknown): ProviderError {
  if (err instanceof ProviderError) return err;
  return new ProviderError('BAD_RESPONSE', `${provider.id} failed unexpectedly.`);
}

/**
 * Runs the request against each provider in turn. A TRANSIENT failure (network, 5xx) is retried on the same
 * provider up to MAX_TRANSIENT_RETRIES times with jittered backoff. A rate limit puts that provider on cooldown, and
 * any other ProviderError falls through to the next one. Throws NO_CREDENTIALS when nothing is available and the
 * last error when every provider failed, so the caller can drop to its deterministic path.
 */
export const MAX_TRANSIENT_RETRIES = 2;

/** 0.5s, then 1s, each plus up to 50% jitter so parallel agents do not retry in lockstep. */
export function transientBackoffMs(attempt: number, random: () => number = Math.random): number {
  const base = 500 * 2 ** attempt;
  return Math.round(base + base * 0.5 * random());
}

/**
 * Model and effort per provider. The request's and the role's belong to the first provider named;
 * any other provider gets its own legacy model or default, and no effort.
 */
function modelPicker(role: ProviderRole, root: string, request: ChainRequest, options: RegistryOptions) {
  const roleSet = roleSetting(role, root, options);
  const ownModels = (options.config ?? loadProviderConfig(root)).models ?? {};
  const primaryId = orderedIds(role, root, options)[0];
  const roleOwnsPrimary = primaryId === normalizeProviderId(roleSet.provider);
  return (provider: Provider): { model: string; effort?: string } => {
    const own = ownModels[provider.id] ?? provider.defaultModel;
    if (normalizeProviderId(provider.id) !== primaryId) return { model: own };
    const owned = roleOwnsPrimary ? roleSet : { model: null, effort: null };
    return {
      model: request.model ?? owned.model ?? own,
      effort: request.effort ?? owned.effort ?? undefined,
    };
  };
}

function cooldownSettings(root: string, options: RegistryOptions): Record<string, number> {
  const settings = options.config ? parseSettings(options.config) : loadSettings(resolveMainRoot(root));
  return settings.limits.cooldownMinutes;
}

export async function completeWithChain(
  role: ProviderRole,
  root: string,
  request: ChainRequest,
  options: RegistryOptions = {},
): Promise<ChainResult> {
  const chain = resolveProviderChain(role, root, options);
  if (!chain.length) throw new ProviderError('NO_CREDENTIALS', 'No provider is available (no login, key or all cooling down).');

  const pick = modelPicker(role, root, request, options);
  // Read before any call: an invalid setting fails here, not inside the failure handler below.
  const cooldowns = cooldownSettings(root, options);
  const now = options.deps?.now ?? Date.now;
  let lastError: ProviderError | null = null;

  const sleep = options.deps?.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  for (const provider of chain) {
    const { model, effort } = pick(provider);
    for (let attempt = 0; ; attempt++) {
      try {
        const text = await provider.complete({ ...request, model, effort } as CompleteRequest, root);
        return { provider: provider.id, model, text };
      } catch (err) {
        const failure = toProviderError(provider, err);
        lastError = failure;
        if (failure.code === 'TRANSIENT' && attempt < MAX_TRANSIENT_RETRIES) {
          await sleep(transientBackoffMs(attempt));
          continue;
        }
        if (failure.code === 'RATE_LIMITED') setProviderCooldown(root, provider.id, failure.retryAfterMs ?? cooldownMsFor(cooldowns, provider.id), now());
        break;
      }
    }
  }
  throw lastError ?? new ProviderError('BAD_RESPONSE', 'Every provider failed.');
}
