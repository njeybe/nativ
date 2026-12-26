import { connect, disconnect, type ConnectDeps, type DisconnectDeps } from '../../providers/connect.js';
import type { CurrentProviderId } from '../../providers/types.js';
import { HttpError } from '../http-utils.js';
import type { RouteReply } from './settings-routes.js';

const CLI_IDS = ['claude-cli', 'codex-cli', 'gemini-cli', 'antigravity-cli'];
const API_IDS = ['claude-api', 'openai-api', 'gemini-api'];

function providerOf(body: Record<string, unknown>, allowed: string[]): CurrentProviderId {
  const id = body.provider;
  if (typeof id !== 'string' || !allowed.includes(id)) {
    throw new HttpError(400, 'VALIDATION_ERROR', '"provider" is not a known provider for this route');
  }
  return id as CurrentProviderId;
}

/** POST /api/pipeline/providers/connect: starts a CLI sign-in. */
export async function handleProviderConnect(
  root: string,
  body: Record<string, unknown>,
  deps: ConnectDeps = {},
): Promise<RouteReply> {
  const id = body.provider;
  if (typeof id === 'string' && API_IDS.includes(id)) {
    throw new HttpError(400, 'LOGIN_UNSUPPORTED', `${id} uses an API key, not a CLI sign-in`);
  }
  const provider = providerOf(body, CLI_IDS);
  const result = await connect(root, provider, {}, deps);
  if (result.state === 'unsupported') {
    throw new HttpError(400, 'LOGIN_UNSUPPORTED', `${provider} has no confirmed sign-in command`);
  }
  return { status: 200, body: { ok: true, state: result.state, reason: result.reason ?? null } };
}

/** POST /api/pipeline/providers/key: the value goes only to the store, never back out. */
export async function handleProviderKey(
  root: string,
  body: Record<string, unknown>,
  deps: ConnectDeps = {},
): Promise<RouteReply> {
  const provider = providerOf(body, API_IDS);
  const key = body.key;
  if (typeof key !== 'string' || key.trim() === '') {
    throw new HttpError(400, 'VALIDATION_ERROR', '"key" must be a non-empty string');
  }
  // connect() checks the key with the provider and saves it only when accepted.
  const result = await connect(root, provider, { apiKey: key }, deps);
  if (result.state === 'connected') {
    return { status: 200, body: { ok: true, source: 'system credential store', present: true } };
  }
  // Every failed API connect sets a code and a reason; the defaults only narrow the optional fields.
  const { code = 'KEY_NOT_SAVED', reason = 'The key was not saved.' } = result; // nativ-allow-fallback
  if (code === 'KEY_FROM_ENVIRONMENT' || code === 'KEY_CHANGE_RUNNING') {
    throw new HttpError(409, code, reason);
  }
  if (code === 'CREDENTIAL_STORE_UNAVAILABLE') throw new HttpError(503, code, reason);
  if (code === 'CREDENTIAL_STORE_INVALID' || code === 'KEY_INVALID_FORMAT') {
    throw new HttpError(400, 'VALIDATION_ERROR', reason);
  }
  return { status: 200, body: { ok: false, code, state: result.state, present: false, reason } };
}

/** POST /api/pipeline/providers/disconnect: removes a saved key. */
export async function handleProviderDisconnect(
  root: string,
  body: Record<string, unknown>,
  deps: DisconnectDeps = {},
): Promise<RouteReply> {
  const provider = providerOf(body, API_IDS);
  const result = await disconnect(root, provider, deps);
  if (result.ok) return { status: 200, body: { ok: true, removed: result.removed } };
  if (result.code === 'KEY_FROM_ENVIRONMENT' || result.code === 'KEY_CHANGE_RUNNING') {
    throw new HttpError(409, result.code, result.message);
  }
  if (result.code === 'CREDENTIAL_STORE_UNAVAILABLE') throw new HttpError(503, result.code, result.message);
  if (result.code === 'CREDENTIAL_STORE_INVALID') throw new HttpError(400, 'VALIDATION_ERROR', result.message);
  throw new HttpError(400, 'VALIDATION_ERROR', result.message);
}
