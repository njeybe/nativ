import { checkAccess, type AccessResult } from './access.js';
import { hasProviderKey, noKeyMessage, resolveProviderKey, type KeyedProviderDeps } from './anthropic-key.js';
import { ProviderError, stripJsonFence, type CompleteRequest, type Provider, type ProviderDeps } from './types.js';

import Anthropic from '@anthropic-ai/sdk';

const API = 'https://api.anthropic.com/v1';

// The only place the SDK client is built: pinned to the official host, key from nativ.
export function createPinnedAnthropicClient(apiKey: string, fetch?: typeof globalThis.fetch): Anthropic {
  // The SDK reads the custom headers variable only while constructing, so hide it then.
  const customHeaders = process.env.ANTHROPIC_CUSTOM_HEADERS;
  delete process.env.ANTHROPIC_CUSTOM_HEADERS;
  try {
    return new Anthropic({ apiKey, authToken: null, baseURL: 'https://api.anthropic.com', fetch });
  } finally {
    if (customHeaders !== undefined) process.env.ANTHROPIC_CUSTOM_HEADERS = customHeaders;
  }
}
const API_VERSION = '2023-06-01';
const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_TOKENS = 4096;

interface MessagesBody {
  content?: Array<{ type?: string; text?: string }>;
}

function requireKey(deps: KeyedProviderDeps): string {
  const key = resolveProviderKey('claude-api', deps);
  if (!key) throw new ProviderError('NO_CREDENTIALS', noKeyMessage('claude-api'));
  return key;
}

async function send(
  doFetch: typeof fetch, url: string, init: RequestInit, timeout: number,
): Promise<Response> {
  let res: Response;
  try {
    res = await doFetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
  } catch (err) {
    const name = (err as { name?: string } | null)?.name ?? '';
    if (name === 'TimeoutError' || name === 'AbortError') {
      throw new ProviderError('TIMEOUT', `Claude API did not answer within ${timeout}ms.`);
    }
    throw new ProviderError('TRANSIENT', 'Could not reach Claude API.');
  }
  if (res.status === 429) {
    const seconds = Number(res.headers.get('retry-after'));
    const wait = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
    throw new ProviderError('RATE_LIMITED', 'Claude API rate limit reached.', wait);
  }
  if (res.status === 401 || res.status === 403) {
    throw new ProviderError('NO_CREDENTIALS', 'The Anthropic API key was rejected.');
  }
  if (res.status >= 500) throw new ProviderError('TRANSIENT', `Claude API responded with HTTP ${res.status}.`);
  if (!res.ok) throw new ProviderError('BAD_RESPONSE', `Claude API responded with HTTP ${res.status}.`);
  return res;
}

function headers(key: string): Record<string, string> {
  return { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': API_VERSION };
}

export function createClaudeApiProvider(deps: KeyedProviderDeps = {}): Provider {
  const doFetch = deps.fetch ?? globalThis.fetch;

  return {
    id: 'claude-api',
    // No built-in model: the role's model setting must name one.
    defaultModel: '',

    hasCredentials(root: string): boolean {
      return hasProviderKey('claude-api', deps);
    },

    async complete(request: CompleteRequest, root: string): Promise<string> {
      const key = requireKey(deps);
      if (!request.model) {
        throw new ProviderError('NO_MODEL', 'No model set for claude-api. Set roles.<role>.model.');
      }
      const body = {
        model: request.model,
        max_tokens: MAX_TOKENS,
        ...(request.system ? { system: request.system } : {}),
        messages: [{ role: 'user', content: request.prompt }],
      };
      const res = await send(
        doFetch,
        `${API}/messages`,
        { method: 'POST', headers: headers(key), body: JSON.stringify(body) },
        request.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      );
      let parsed: MessagesBody;
      try {
        parsed = (await res.json()) as MessagesBody;
      } catch {
        throw new ProviderError('BAD_RESPONSE', 'Claude API returned a body that is not JSON.');
      }
      const text = parsed.content?.find((part) => part.type === 'text')?.text;
      if (!text) throw new ProviderError('BAD_RESPONSE', 'Claude API returned no text.');
      return request.json ? stripJsonFence(text) : text;
    },
  };
}

/** Key presence only; the key itself is never reported. */
export function claudeApiAccess(root: string, deps: ProviderDeps = {}): Promise<AccessResult> {
  return checkAccess(root, 'claude-api', deps);
}

export interface ClaudeApiModel {
  id: string;
  efforts: string[] | null;
}

/** Effort levels from capabilities.effort: the keys marked supported, or null. */
function effortLevels(capabilities: unknown): string[] | null {
  const effort = (capabilities as { effort?: unknown } | null)?.effort;
  if (Array.isArray(effort)) {
    const levels = effort.filter((e): e is string => typeof e === 'string');
    return levels.length > 0 ? levels : null;
  }
  if (!effort || typeof effort !== 'object') return null;
  const levels = Object.entries(effort as Record<string, unknown>)
    .filter(([, v]) => (v as { supported?: unknown } | null)?.supported === true)
    .map(([name]) => name);
  return levels.length > 0 ? levels : null;
}

/** Models from GET /v1/models with the effort levels the API reports. */
export async function listClaudeApiModelDetails(
  root: string,
  deps: KeyedProviderDeps = {},
): Promise<ClaudeApiModel[]> {
  const key = requireKey(deps);
  const res = await send(
    deps.fetch ?? globalThis.fetch,
    `${API}/models?limit=100`,
    { method: 'GET', headers: headers(key) },
    DEFAULT_TIMEOUT_MS,
  );
  let parsed: { data?: Array<{ id?: string; capabilities?: unknown }> };
  try {
    parsed = (await res.json()) as typeof parsed;
  } catch {
    throw new ProviderError('BAD_RESPONSE', 'Claude API returned a body that is not JSON.');
  }
  return (parsed.data ?? [])
    .filter((m): m is { id: string; capabilities?: unknown } => typeof m.id === 'string')
    .map((m) => ({ id: m.id, efforts: effortLevels(m.capabilities) }));
}

/** Model ids from GET /v1/models. */
export async function listClaudeApiModels(root: string, deps: KeyedProviderDeps = {}): Promise<string[]> {
  return (await listClaudeApiModelDetails(root, deps)).map((m) => m.id);
}
