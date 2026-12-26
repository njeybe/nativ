import { listClaudeApiModels } from './claude-api.js';
import type { ApiProvider } from './api-key.js';
import { listGeminiApiModels } from './gemini.js';
import { listOpenAiModels } from './openai-api.js';
import { ProviderError, type ProviderDeps } from './types.js';

export type KeyCheckResult = 'accepted' | 'rejected' | 'rate-limited' | 'unreachable';

export interface KeyCheckDeps extends ProviderDeps {
  /** Total time limit for one check; tests shorten it. */
  keyCheckMs?: number;
}

const TOTAL_MS = 20_000;

// The cheapest model list per provider; the variable is where that list call reads its key.
type ListCall = (root: string, deps: ProviderDeps) => Promise<unknown>;
const CHECKS: Record<ApiProvider, { variable: string; list: ListCall }> = {
  'claude-api': { variable: 'NATIV_ANTHROPIC_API_KEY', list: listClaudeApiModels },
  'openai-api': { variable: 'NATIV_OPENAI_API_KEY', list: listOpenAiModels },
  'gemini-api': { variable: 'NATIV_GEMINI_API_KEY', list: listGeminiApiModels },
};

// Only the error code is read: its text may come from the provider or the network layer.
function resultOf(error: unknown): KeyCheckResult {
  const code = error instanceof ProviderError ? error.code : null;
  if (code === 'NO_CREDENTIALS') return 'rejected';
  if (code === 'RATE_LIMITED') return 'rate-limited';
  return 'unreachable';
}

// The typed key goes in as the variable the list call reads first, so the store is never consulted.
async function listWithKey(
  root: string,
  id: ApiProvider,
  key: string,
  deps: ProviderDeps,
): Promise<KeyCheckResult> {
  const check = CHECKS[id];
  try {
    await check.list(root, { ...deps, env: { [check.variable]: key } });
    return 'accepted';
  } catch (error) {
    return resultOf(error);
  }
}

/**
 * Tries a typed key against the provider's model list. Returns one of four results and never
 * rejects; no text from the provider or the network layer leaves this function.
 */
export async function checkTypedKey(
  root: string,
  id: ApiProvider,
  key: string,
  deps: KeyCheckDeps = {},
): Promise<KeyCheckResult> {
  const controller = new AbortController();
  const doFetch = deps.fetch ?? globalThis.fetch;
  const scopedFetch: typeof fetch = (input, init) => doFetch(input, { ...init, signal: controller.signal });
  const timer = setTimeout(() => controller.abort(), deps.keyCheckMs ?? TOTAL_MS);
  // Resolves on the deadline even when a provider call ignores its abort signal.
  const deadline = new Promise<KeyCheckResult>((resolve) => {
    controller.signal.addEventListener('abort', () => resolve('unreachable'), { once: true });
  });
  try {
    return await Promise.race([listWithKey(root, id, key, { ...deps, fetch: scopedFetch }), deadline]);
  } finally {
    clearTimeout(timer);
  }
}
