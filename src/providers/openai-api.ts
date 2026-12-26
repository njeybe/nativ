import { hasProviderKey, noKeyMessage, resolveProviderKey, type KeyedProviderDeps } from './anthropic-key.js';
import { ProviderError, stripJsonFence, type CompleteRequest, type Provider } from './types.js';

const DEFAULT_TIMEOUT_MS = 60_000;
const BASE_URL = 'https://api.openai.com/v1';

/** One chat request for the API launcher; the key goes only in the header. */
export function postOpenAiChat(
  doFetch: typeof fetch,
  secret: string,
  body: unknown,
  signal: AbortSignal,
): Promise<Response> {
  return doFetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` },
    body: JSON.stringify(body),
    signal,
  });
}

async function send(doFetch: typeof fetch, url: string, init: RequestInit, timeout: number): Promise<Response> {
  let res: Response;
  try {
    res = await doFetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
  } catch (err) {
    const name = (err as { name?: string } | null)?.name ?? '';
    if (name === 'TimeoutError' || name === 'AbortError') {
      throw new ProviderError('TIMEOUT', `OpenAI did not answer within ${timeout}ms.`);
    }
    throw new ProviderError('TRANSIENT', 'Could not reach OpenAI.');
  }
  if (res.status === 429) {
    const seconds = Number(res.headers.get('retry-after'));
    const wait = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
    throw new ProviderError('RATE_LIMITED', 'OpenAI rate limit reached.', wait);
  }
  if (res.status === 401 || res.status === 403) {
    throw new ProviderError('NO_CREDENTIALS', 'The OpenAI API key was rejected.');
  }
  if (res.status >= 500) throw new ProviderError('TRANSIENT', `OpenAI responded with HTTP ${res.status}.`);
  if (!res.ok) throw new ProviderError('BAD_RESPONSE', `OpenAI responded with HTTP ${res.status}.`);
  return res;
}

async function readJson<T>(res: Response): Promise<T> {
  try {
    return (await res.json()) as T;
  } catch {
    throw new ProviderError('BAD_RESPONSE', 'OpenAI returned a body that is not JSON.');
  }
}

export interface OpenAiApiRequest extends CompleteRequest {
  /** Sent as `reasoning_effort`; unset sends nothing. */
  effort?: string;
}

export function createOpenAiApiProvider(deps: KeyedProviderDeps = {}): Provider {
  const doFetch = deps.fetch ?? globalThis.fetch;

  return {
    id: 'openai-api',
    // Empty on purpose: the model comes from settings or the request, never from this file.
    defaultModel: '',

    hasCredentials(root: string): boolean {
      return hasProviderKey('openai-api', deps);
    },

    async complete(request: OpenAiApiRequest, root: string): Promise<string> {
      const apiKey = resolveProviderKey('openai-api', deps);
      if (!apiKey) throw new ProviderError('NO_CREDENTIALS', noKeyMessage('openai-api'));
      if (!request.model) {
        throw new ProviderError('NO_MODEL', 'No model set for openai-api. Set roles.<role>.model in settings.');
      }
      const messages = [
        ...(request.system ? [{ role: 'system', content: request.system }] : []),
        { role: 'user', content: request.prompt },
      ];
      const body = {
        model: request.model,
        messages,
        ...(request.json ? { response_format: { type: 'json_object' } } : {}),
        ...(request.effort ? { reasoning_effort: request.effort } : {}),
      };
      // The key travels in a header only, never the URL or body.
      const res = await send(doFetch, `${BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
      }, request.timeoutMs ?? DEFAULT_TIMEOUT_MS);

      const data = await readJson<{ choices?: Array<{ message?: { content?: unknown } }> }>(res);
      const out = data.choices?.[0]?.message?.content;
      if (typeof out !== 'string' || !out.trim()) throw new ProviderError('BAD_RESPONSE', 'OpenAI returned no text.');
      return request.json ? stripJsonFence(out) : out;
    },
  };
}

export async function listOpenAiModels(root: string, deps: KeyedProviderDeps = {}): Promise<string[]> {
  const apiKey = resolveProviderKey('openai-api', deps);
  if (!apiKey) throw new ProviderError('NO_CREDENTIALS', noKeyMessage('openai-api'));
  const res = await send(deps.fetch ?? globalThis.fetch, `${BASE_URL}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  }, DEFAULT_TIMEOUT_MS);
  const data = await readJson<{ data?: Array<{ id?: unknown }> }>(res);
  if (!Array.isArray(data.data)) throw new ProviderError('BAD_RESPONSE', 'OpenAI returned no model list.');
  const ids = data.data.map((m) => m.id).filter((id): id is string => typeof id === 'string');
  return ids.filter(isChatModel);
}

// The list API has no capability field, so chat models are told apart by family name.
const CHAT_FAMILY = /^(gpt-|chatgpt-|o\d)/;
const NON_CHAT = /(embedding|whisper|tts|transcribe|dall-e|image|moderation|audio|realtime|search|instruct|codex)/;

function isChatModel(id: string): boolean {
  return CHAT_FAMILY.test(id) && !NON_CHAT.test(id);
}
