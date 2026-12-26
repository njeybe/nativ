import { hasProviderKey, noKeyMessage, resolveProviderKey, type KeyedProviderDeps } from './anthropic-key.js';
import { ProviderError, stripJsonFence, type CompleteRequest, type Provider } from './types.js';

/** A stalled call aborts here and the caller falls through to the next provider. */
const DEFAULT_TIMEOUT_MS = 15_000;

/** Nativ's own Gemini key (NATIV_ variable or the store); generic names are never read. */
export function resolveGeminiApiKey(_root: string, env: NodeJS.ProcessEnv = process.env): string | null {
  return resolveProviderKey('gemini-api', {}, env);
}

/** One generateContent request for the API launcher; the key goes in a header, never the URL. */
export function postGeminiGenerate(
  doFetch: typeof fetch,
  secret: string,
  model: string,
  body: unknown,
  signal: AbortSignal,
): Promise<Response> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  return doFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': secret },
    body: JSON.stringify(body),
    signal,
  });
}

interface GeminiBody {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
}

/** Gemini API adapter; the model comes from the request or the role config. */
export function createGeminiApiProvider(deps: KeyedProviderDeps = {}, id: 'gemini' | 'gemini-api' = 'gemini-api'): Provider {
  const doFetch = deps.fetch ?? globalThis.fetch;

  return {
    id,
    defaultModel: '',

    hasCredentials(root: string): boolean {
      return hasProviderKey('gemini-api', deps);
    },

    async complete(request: CompleteRequest, root: string): Promise<string> {
      const apiKey = resolveProviderKey('gemini-api', deps);
      if (!apiKey) throw new ProviderError('NO_CREDENTIALS', noKeyMessage('gemini-api'));

      const model = request.model ?? '';
      if (!model) throw new ProviderError('NO_MODEL', 'No model set for gemini-api. Set roles.<role>.model.');
      const timeout = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      const text = request.system ? `${request.system}\n\n${request.prompt}` : request.prompt;

      let res: Response;
      try {
        // The key travels in a header, never the URL, so it cannot leak through logged or proxied URLs.
        res = await doFetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            contents: [{ parts: [{ text }] }],
            generationConfig: { ...(request.json ? { responseMimeType: 'application/json' } : {}), temperature: 0.2 },
          }),
          signal: AbortSignal.timeout(timeout),
        });
      } catch (err) {
        const name = (err as { name?: string } | null)?.name ?? '';
        if (name === 'TimeoutError' || name === 'AbortError') throw new ProviderError('TIMEOUT', `Gemini did not answer within ${timeout}ms.`);
        // fetch only throws here when the request never got an answer: DNS, refused or reset connection.
        throw new ProviderError('TRANSIENT', 'Could not reach Gemini.');
      }

      if (res.status === 429) {
        const seconds = Number(res.headers.get('retry-after'));
        throw new ProviderError('RATE_LIMITED', 'Gemini rate limit reached.', Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined);
      }
      if (res.status === 401 || res.status === 403) throw new ProviderError('NO_CREDENTIALS', 'The Gemini API key was rejected.');
      if (res.status >= 500) throw new ProviderError('TRANSIENT', `Gemini responded with HTTP ${res.status}.`);
      if (!res.ok) throw new ProviderError('BAD_RESPONSE', `Gemini responded with HTTP ${res.status}.`);

      let body: GeminiBody;
      try {
        body = (await res.json()) as GeminiBody;
      } catch {
        throw new ProviderError('BAD_RESPONSE', 'Gemini returned a body that is not JSON.');
      }
      const out = body.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!out) throw new ProviderError('BAD_RESPONSE', 'Gemini returned no text.');
      return request.json ? stripJsonFence(out) : out;
    },
  };
}

interface GeminiModelList {
  models?: Array<{ name?: unknown; supportedGenerationMethods?: unknown }>;
}

// The list metadata has no modalities, so non-chat families are excluded by name.
const NON_CHAT = /tts|image|imagen|embed|lyria|robotics|computer-use|transcribe|deep-research|nano-banana|veo|aqa|audio|live/i;

function canGenerate(entry: { name?: unknown; supportedGenerationMethods?: unknown }): boolean {
  if (typeof entry.name === 'string' && NON_CHAT.test(entry.name)) return false;
  const methods = entry.supportedGenerationMethods;
  if (!Array.isArray(methods)) return true;
  return methods.includes('generateContent');
}

/** Model ids from the Gemini API models.list; the key travels only in a header. */
export async function listGeminiApiModels(root: string, deps: KeyedProviderDeps = {}): Promise<string[]> {
  const apiKey = resolveProviderKey('gemini-api', deps);
  if (!apiKey) throw new ProviderError('NO_CREDENTIALS', noKeyMessage('gemini-api'));
  const doFetch = deps.fetch ?? globalThis.fetch;
  let res: Response;
  try {
    res = await doFetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', {
      headers: { 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
  } catch (err) {
    const name = (err as { name?: string } | null)?.name ?? '';
    if (name === 'TimeoutError' || name === 'AbortError') throw new ProviderError('TIMEOUT', 'Gemini did not list models in time.');
    throw new ProviderError('TRANSIENT', 'Could not reach Gemini.');
  }
  if (res.status === 429) throw new ProviderError('RATE_LIMITED', 'Gemini rate limit reached.');
  if (res.status === 401 || res.status === 403) throw new ProviderError('NO_CREDENTIALS', 'The Gemini API key was rejected.');
  if (res.status >= 500) throw new ProviderError('TRANSIENT', `Gemini responded with HTTP ${res.status}.`);
  if (!res.ok) throw new ProviderError('BAD_RESPONSE', `Gemini responded with HTTP ${res.status}.`);
  let body: GeminiModelList;
  try {
    body = (await res.json()) as GeminiModelList;
  } catch {
    throw new ProviderError('BAD_RESPONSE', 'Gemini returned a body that is not JSON.');
  }
  if (!Array.isArray(body.models)) throw new ProviderError('BAD_RESPONSE', 'Gemini returned no model list.');
  return body.models
    .filter(canGenerate)
    .map((m) => m.name)
    .filter((name): name is string => typeof name === 'string')
    .map((name) => name.replace(/^models\//, ''));
}
