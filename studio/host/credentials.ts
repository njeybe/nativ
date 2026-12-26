import { z } from 'zod'
import { type Confirm, type KeyAction } from './confirm.ts'
import { Core, HostError, SIGN_IN_AGAIN, signInAgain } from './core.ts'
import { neverReached, reportWriteFault, signedOutAfterWrite } from './jobs.ts'
import { isRecord } from './project.ts'

// Core's own check runs up to 20 seconds, so a key call gets 45 and the browser's 60 wait longer.
export const DEFAULT_LIMITS = { key: 45_000, connect: 310_000 }

export type ConnectJob =
  | { state: 'running' }
  | { state: 'done'; connected: boolean }
  | { state: 'failed'; message: string }
  | { state: 'unknown' }

export type CredentialInput = {
  core: Core
  cookie: string
  signed: () => boolean
  session: string
  confirm?: Confirm
  connects: Map<string, ConnectJob>
  limits: typeof DEFAULT_LIMITS
  payload: unknown
  query: URLSearchParams
}

export const CREDENTIAL_ROUTES = [
  'POST /api/providers/code',
  'POST /api/providers/key',
  'POST /api/providers/remove',
  'POST /api/providers/connect',
  'GET /api/providers/connect',
]

const API_PROVIDERS = ['claude-api', 'openai-api', 'gemini-api'] as const
const CLI_PROVIDERS = ['claude-cli', 'codex-cli', 'gemini-cli', 'antigravity-cli'] as const
const apiProvider = z.enum(API_PROVIDERS)
const code = z.string().regex(/^\d{6}$/)
const codeInput = z.strictObject({ action: z.enum(['save', 'remove']), provider: apiProvider })
const saveInput = z.strictObject({
  provider: apiProvider,
  key: z.string().min(1).max(512),
  code,
})
const removeInput = z.strictObject({ provider: apiProvider, code })
const cliInput = z.strictObject({ provider: z.enum(CLI_PROVIDERS) })

const INVALID = 'Invalid key request.'
const NO_TERMINAL = 'Changing a key needs the terminal where nativ studio runs.'
const NO_CODE = 'No code is open for this change. Ask for a new code.'
const WRONG_CODE = 'That code is not right. Check the terminal for the code.'
const UNKNOWN = 'Studio could not confirm the change. Check the provider list before trying again.'
const KEY_FALLBACK = 'Core could not change this key.'
const CLI_FAILED = 'The sign-in did not finish. Check the terminal.'
const CLI_UNSUPPORTED = 'This provider has no sign-in command.'

// Core's codes with fixed texts; a reason from Core is never shown, since it may name the key.
const KEY_TEXTS: Record<string, string> = {
  KEY_REJECTED: 'The provider did not accept this key. The saved key is unchanged.',
  KEY_RATE_LIMITED: 'The provider is limiting key checks right now. Try again later.',
  KEY_UNREACHABLE: 'Studio could not reach the provider to check this key.',
  KEY_NOT_SAVED: 'The key was not saved. The saved key is unchanged.',
  KEY_FROM_ENVIRONMENT: 'An environment variable sets this key, so Studio cannot change it.',
  KEY_CHANGE_RUNNING: 'Another change to this key is still running.',
  CREDENTIAL_STORE_UNAVAILABLE: 'Core cannot reach the system credential store on this computer.',
  KEY_RESTORE_FAILED:
    'The previous key may no longer work. Check the connection before starting more work.',
}

// A refusal the browser counts down; retryAfter is the whole seconds to wait.
export class WaitError extends HostError {
  retryAfter: number

  constructor(message: string, retryAfter: number) {
    super(429, message)
    this.retryAfter = retryAfter
  }
}

const tooMany = (seconds: number) =>
  `Too many wrong codes. Wait ${seconds} seconds, then ask for a new code.`
const waiting = (seconds: number) => `Wait ${seconds} seconds before asking for a new code.`

function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new HostError(400, INVALID)
  return parsed.data
}

function needTerminal(input: CredentialInput) {
  if (!input.confirm) throw new HostError(403, NO_TERMINAL)
  return input.confirm
}

// Runs before anything is sent to Core, so a wrong code never reaches the store.
function checkCode(input: CredentialInput, action: KeyAction, provider: string, given: string) {
  const confirm = needTerminal(input)
  const verdict = confirm.verify(input.session, action, provider, given)
  if (verdict === 'ok') return
  if (verdict === 'wait' || verdict === 'ended') {
    const seconds = confirm.waitSeconds()
    throw new WaitError(tooMany(seconds), seconds)
  }
  if (verdict === 'wrong') throw new HostError(422, WRONG_CODE)
  throw new HostError(422, NO_CODE)
}

async function ensureOwner(input: CredentialInput) {
  if (!input.signed()) throw new HostError(401, signInAgain)
  if (!(await input.core.human(input.cookie))) throw new HostError(403, SIGN_IN_AGAIN)
}

type CoreReply = { status: number; raw: unknown }

// Null when the change is unknown: no answer in time, a broken connection, or an unreadable 200 body.
async function coreWrite(
  input: CredentialInput,
  path: string,
  body: object,
  limit: number,
): Promise<CoreReply | null> {
  const response = await fetch(input.core.origin + '/api/pipeline/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: input.cookie },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(limit),
  }).catch((err: unknown) => {
    if (neverReached(err)) throw new HostError(503, 'Core is unavailable.', 'core-unavailable')
    reportWriteFault('POST /api/pipeline/' + path, err)
    return null
  })
  if (!response) return null
  const parsed = await response.json().then((raw: unknown) => ({ raw }), () => null)
  if (parsed) return { status: response.status, raw: parsed.raw }
  return response.ok ? null : { status: response.status, raw: null }
}

function coreCode(raw: unknown) {
  return isRecord(raw) && typeof raw.code === 'string' ? raw.code : ''
}

function keyStatus(code: string) {
  if (code === 'KEY_FROM_ENVIRONMENT' || code === 'KEY_CHANGE_RUNNING') return 409
  if (code === 'CREDENTIAL_STORE_UNAVAILABLE') return 503
  return 422
}

function keyFailure(reply: CoreReply) {
  if (reply.status === 403) return new HostError(403, SIGN_IN_AGAIN)
  const code = coreCode(reply.raw)
  if (Object.hasOwn(KEY_TEXTS, code)) return new HostError(keyStatus(code), KEY_TEXTS[code])
  if (reply.status >= 500) return new HostError(503, 'Core is unavailable.', 'core-unavailable')
  return new HostError(422, KEY_FALLBACK)
}

// A timeout is unknown: the provider state is read again and the change is never retried.
async function changeKey(input: CredentialInput, path: string, body: object) {
  const reply = await coreWrite(input, path, body, input.limits.key)
  if (!reply) {
    await input.core.providers()
    return { ok: false, outcome: 'unknown', message: UNKNOWN }
  }
  const succeeded = reply.status === 200 && isRecord(reply.raw) && reply.raw.ok === true
  if (!input.signed()) throw signedOutAfterWrite(succeeded)
  if (!succeeded) throw keyFailure(reply)
  return { ok: true }
}

async function requestCode(input: CredentialInput) {
  const { action, provider } = parse(codeInput, input.payload)
  const confirm = needTerminal(input)
  if (!input.signed()) throw new HostError(401, signInAgain)
  const seconds = confirm.request(input.session, action, provider)
  if (seconds > 0) throw new WaitError(waiting(seconds), seconds)
  return { ok: true }
}

async function saveKey(input: CredentialInput) {
  const body = parse(saveInput, input.payload)
  checkCode(input, 'save', body.provider, body.code)
  await ensureOwner(input)
  return changeKey(input, 'providers/key', { provider: body.provider, key: body.key })
}

async function removeKey(input: CredentialInput) {
  const body = parse(removeInput, input.payload)
  checkCode(input, 'remove', body.provider, body.code)
  await ensureOwner(input)
  return changeKey(input, 'providers/disconnect', { provider: body.provider })
}

function connectFailure(reply: CoreReply): ConnectJob {
  const code = coreCode(reply.raw)
  if (reply.status === 403) return { state: 'failed', message: SIGN_IN_AGAIN }
  if (code === 'LOGIN_UNSUPPORTED') return { state: 'failed', message: CLI_UNSUPPORTED }
  return { state: 'failed', message: CLI_FAILED }
}

// The sign-in runs in the background; the browser checks it with GET.
async function runConnect(input: CredentialInput, provider: string, running: ConnectJob) {
  const settle = (next: ConnectJob) => {
    if (input.connects.get(provider) === running) input.connects.set(provider, next)
  }
  const reply = await coreWrite(input, 'providers/connect', { provider }, input.limits.connect)
  if (!reply) return settle({ state: 'unknown' })
  const succeeded = reply.status === 200 && isRecord(reply.raw) && reply.raw.ok === true
  if (!succeeded) return settle(connectFailure(reply))
  const connected = isRecord(reply.raw) && reply.raw.state === 'connected'
  return settle({ state: 'done', connected })
}

async function startConnect(input: CredentialInput) {
  const { provider } = parse(cliInput, input.payload)
  await ensureOwner(input)
  const current = input.connects.get(provider)
  if (current?.state === 'running') return { ok: true, job: current }
  const running: ConnectJob = { state: 'running' }
  input.connects.set(provider, running)
  void runConnect(input, provider, running).catch(() => {
    input.connects.set(provider, { state: 'failed', message: CLI_FAILED })
  })
  return { ok: true, job: running }
}

function checkConnect(input: CredentialInput) {
  const { provider } = parse(cliInput, { provider: input.query.get('provider') })
  return { ok: true, job: input.connects.get(provider) ?? { state: 'unknown' } }
}

const handlers: Record<(typeof CREDENTIAL_ROUTES)[number], (input: CredentialInput) => Promise<unknown>> = {
  'POST /api/providers/code': requestCode,
  'POST /api/providers/key': saveKey,
  'POST /api/providers/remove': removeKey,
  'POST /api/providers/connect': startConnect,
  'GET /api/providers/connect': async (input) => checkConnect(input),
}

export function credentialRoute(route: (typeof CREDENTIAL_ROUTES)[number], input: CredentialInput) {
  return handlers[route](input)
}
