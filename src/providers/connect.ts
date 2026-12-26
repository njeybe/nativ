import { refuseHeadless } from '../core/human-gate.js';
import { deleteApiKey, saveApiKey } from '../core/credential-store.js';
import {
  apiKeyVariable,
  checkAccess,
  restoreAccessCache,
  snapshotAccessCache,
  type AccessResult,
} from './access.js';
import type { ApiProvider } from './api-key.js';
import { listModels, type DiscoveredModel, type DiscoveryDeps } from './discovery.js';
import { checkTypedKey, type KeyCheckDeps, type KeyCheckResult } from './key-check.js';
import { startLogin, type LoginDeps, type LoginState } from './login.js';
import type { CurrentProviderId } from './types.js';

export interface ConnectInput {
  /** Write-only: used for API routes, never returned or put in an error. */
  apiKey?: string;
}

export interface ConnectDeps extends LoginDeps, DiscoveryDeps, KeyCheckDeps {
  /** Injected credential store save; defaults to the system store. */
  saveKey?: (provider: string, value: string) => { undo: () => void };
}

export interface ConnectResult {
  id: CurrentProviderId;
  state: LoginState;
  access: AccessResult | null;
  models: DiscoveredModel[];
  /** Fixed code naming why a connect failed. */
  code?: string;
  /** Fixed text naming why a connect failed. Never a key. */
  reason?: string;
  /** Code or name of an error thrown by the access check after a save. Never its message. */
  checkError?: string;
}

interface ApiOutcome {
  state: LoginState;
  code?: string;
  reason?: string;
  checkError?: string;
}

export interface DisconnectDeps extends ConnectDeps {
  /** Injected credential store delete; true when a key was removed. */
  deleteKey?: (provider: string) => boolean;
}

const API_IDS: readonly string[] = ['claude-api', 'openai-api', 'gemini-api'];
const KEY_MAX_LENGTH = 512;
const PRINTABLE_ASCII = /^[\x21-\x7e]+$/;
// Providers with a key change in flight in this process; a second change is refused.
const changesInFlight = new Set<CurrentProviderId>();

const KEY_FORMAT_REASON =
  'KEY_INVALID_FORMAT: the key must be 512 characters or fewer, with no spaces, control or non-ASCII characters.';
const CHANGE_RUNNING_REASON = 'KEY_CHANGE_RUNNING: another change to this provider key is in progress.';
const NOT_SAVED_REASON = 'KEY_NOT_SAVED: the key was not saved; the saved key was left as it was.';
const RESTORE_FAILED_REASON =
  'KEY_RESTORE_FAILED: the key was not saved, and the previous key may not be back; check the saved key.';

const VERDICT_OUTCOMES: Record<Exclude<KeyCheckResult, 'accepted'>, { code: string; reason: string }> = {
  rejected: {
    code: 'KEY_REJECTED',
    reason: 'KEY_REJECTED: the provider did not accept this key; the saved key was left as it was.',
  },
  'rate-limited': {
    code: 'KEY_RATE_LIMITED',
    reason: 'KEY_RATE_LIMITED: the provider is rate-limiting requests; try later. '
      + 'The saved key was left as it was.',
  },
  unreachable: {
    code: 'KEY_UNREACHABLE',
    reason: 'KEY_UNREACHABLE: the provider could not be reached to check this key. The saved key was left as it was.',
  },
};

/** Connects a provider, then re-checks access and refreshes its models on success. */
export async function connect(
  root: string,
  id: CurrentProviderId,
  input: ConnectInput = {},
  deps: ConnectDeps = {},
): Promise<ConnectResult> {
  const outcome: ApiOutcome = API_IDS.includes(id)
    ? await connectApi(root, id, input, deps)
    : { state: (await startLogin(root, id, deps)).state };
  if (outcome.state !== 'connected') return { id, ...outcome, access: null, models: [] };
  const access = await checkAccess(root, id, { ...deps, fresh: true });
  const list = await listModels(root, id, { ...deps, refresh: true });
  return { id, state: outcome.state, access, models: list.models };
}

// Only a trimmed, printable ASCII key of at most 512 characters is checked or saved.
function cleanKey(raw: string): string | null {
  const key = raw.trim();
  if (key.length === 0 || key.length > KEY_MAX_LENGTH) return null;
  return PRINTABLE_ASCII.test(key) ? key : null;
}

type StoreFailureCode = 'CREDENTIAL_STORE_UNAVAILABLE' | 'CREDENTIAL_STORE_INVALID';

// Fixed texts only: a store error message never carries the key.
function storeFailure(error: unknown, id: CurrentProviderId): { code: StoreFailureCode; reason: string } {
  const code = (error as { code?: string }).code;
  if (code === 'CREDENTIAL_STORE_UNAVAILABLE') {
    return { code, reason: `CREDENTIAL_STORE_UNAVAILABLE: set ${apiKeyVariable(id)} instead.` };
  }
  if (code === 'CREDENTIAL_STORE_INVALID') {
    return { code, reason: 'CREDENTIAL_STORE_INVALID: the key cannot be saved.' };
  }
  throw error;
}

// The code or name only: an error message may carry the key.
function errorKind(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : error.name;
}

async function connectApi(
  root: string,
  id: CurrentProviderId,
  input: ConnectInput,
  deps: ConnectDeps,
): Promise<ApiOutcome> {
  const refuse = deps.refuse ?? ((c: string) => refuseHeadless(c));
  if (refuse(`connect ${id}`)) {
    return { state: 'failed', code: 'REFUSED', reason: 'REFUSED: only a person can save a key here.' };
  }
  if (typeof input.apiKey !== 'string') {
    return { state: 'failed', code: 'KEY_INVALID_FORMAT', reason: KEY_FORMAT_REASON };
  }
  const variable = apiKeyVariable(id);
  const env = deps.env ?? process.env;
  if (variable && env[variable]) {
    const reason = `KEY_FROM_ENVIRONMENT: ${variable} is set and is the key nativ uses; unset it to save here.`;
    return { state: 'failed', code: 'KEY_FROM_ENVIRONMENT', reason };
  }
  const key = cleanKey(input.apiKey);
  if (key === null) return { state: 'failed', code: 'KEY_INVALID_FORMAT', reason: KEY_FORMAT_REASON };
  if (changesInFlight.has(id)) return { state: 'failed', code: 'KEY_CHANGE_RUNNING', reason: CHANGE_RUNNING_REASON };
  changesInFlight.add(id);
  try {
    return await checkThenSave(root, id, key, deps);
  } finally {
    changesInFlight.delete(id);
  }
}

// The key is saved only after the provider accepts it.
async function checkThenSave(
  root: string,
  id: CurrentProviderId,
  key: string,
  deps: ConnectDeps,
): Promise<ApiOutcome> {
  const verdict = await checkTypedKey(root, id as ApiProvider, key, deps);
  if (verdict !== 'accepted') return { state: 'failed', ...VERDICT_OUTCOMES[verdict] };
  const cacheBefore = snapshotAccessCache(root);
  let undo: () => void;
  try {
    undo = (deps.saveKey ?? ((p, v) => saveApiKey(p, v)))(id, key).undo;
  } catch (error) {
    return saveFailure(id, error);
  }
  let checked: AccessResult | null = null;
  let checkError: string | undefined;
  try {
    checked = await checkAccess(root, id, { ...deps, fresh: true });
  } catch (error) {
    // The raw message may carry the key, so only the kind of error is kept.
    checkError = errorKind(error);
  }
  if (checked?.state === 'connected') return { state: 'connected' };
  const undone = rollbackKey(undo);
  restoreAccessCache(root, cacheBefore);
  if (undone) return { state: 'failed', code: 'KEY_NOT_SAVED', reason: NOT_SAVED_REASON, checkError };
  return { state: 'failed', code: 'KEY_RESTORE_FAILED', reason: RESTORE_FAILED_REASON, checkError };
}

function saveFailure(id: CurrentProviderId, error: unknown): ApiOutcome {
  const code = (error as { code?: string }).code;
  if (code === 'CREDENTIAL_STORE_UNAVAILABLE' || code === 'CREDENTIAL_STORE_INVALID') {
    return { state: 'failed', ...storeFailure(error, id) };
  }
  return { state: 'failed', code: 'KEY_NOT_SAVED', reason: NOT_SAVED_REASON };
}

// Returns false when the undo itself failed, so the caller can say so.
function rollbackKey(undo: () => void): boolean {
  try {
    undo();
    return true;
  } catch {
    return false;
  }
}

export type DisconnectCode =
  | 'REFUSED'
  | 'LOGIN_UNSUPPORTED'
  | 'KEY_FROM_ENVIRONMENT'
  | 'KEY_CHANGE_RUNNING'
  | 'CREDENTIAL_STORE_UNAVAILABLE'
  | 'CREDENTIAL_STORE_INVALID';

export interface DisconnectResult {
  id: CurrentProviderId;
  ok: boolean;
  removed: boolean;
  access: AccessResult | null;
  code?: DisconnectCode;
  /** Fixed text, never a key. */
  message: string;
}

function disconnectFail(id: CurrentProviderId, code: DisconnectCode, message: string): DisconnectResult {
  return { id, ok: false, removed: false, access: null, code, message };
}

/** Removes a saved API key, then re-checks access. Human only. */
export async function disconnect(
  root: string,
  id: CurrentProviderId,
  deps: DisconnectDeps = {},
): Promise<DisconnectResult> {
  const refuse = deps.refuse ?? ((c: string) => refuseHeadless(c));
  if (refuse(`disconnect ${id}`)) return disconnectFail(id, 'REFUSED', 'Only a person can disconnect a provider.');
  if (!API_IDS.includes(id)) {
    return disconnectFail(id, 'LOGIN_UNSUPPORTED', `${id} signs in through its own CLI; sign out there.`);
  }
  // A save in flight would store its key after this removal, so the removal waits for the person.
  if (changesInFlight.has(id)) return disconnectFail(id, 'KEY_CHANGE_RUNNING', CHANGE_RUNNING_REASON);
  const variable = apiKeyVariable(id);
  const env = deps.env ?? process.env;
  if (variable && env[variable]) {
    return disconnectFail(id, 'KEY_FROM_ENVIRONMENT', `Set by ${variable}; unset it to disconnect.`);
  }
  let removed: boolean;
  try {
    removed = (deps.deleteKey ?? ((p) => deleteApiKey(p)))(id);
  } catch (error) {
    const failure = storeFailure(error, id);
    return disconnectFail(id, failure.code, failure.reason);
  }
  const access = await checkAccess(root, id, { ...deps, fresh: true });
  const message = removed ? `Removed the saved key for ${id}.` : `No saved key for ${id}; nothing to remove.`;
  return { id, ok: true, removed, access, message };
}
