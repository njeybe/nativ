import { createServer, type Server } from 'node:http'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { STUDIO_API_VERSION } from '../../src/modules/studio-api/index.ts'
import { Confirm } from '../host/confirm.ts'
import { DEFAULT_LIMITS } from '../host/credentials.ts'
import { Core } from '../host/core.ts'
import { Sessions } from '../host/sessions.ts'
import { studioHost } from '../host/server.ts'

async function listen(server: Server, port = 0) {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Cannot bind fixture')
  return address.port
}

type Options = {
  version?: string
  omitVersion?: boolean
  broken?: string
  // GET routes that never answer, to prove the host does not wait on them.
  hang?: string[]
  // Answers the provider key writes; a test can plug in Core's real handler here.
  keyRoute?: (path: string, input: Row) => Promise<{ status: number; body: Row }>
  // Starts Studio with no terminal, so key changes are refused.
  noTerminal?: boolean
  limits?: Partial<typeof DEFAULT_LIMITS>
}

const KEY_WRITES = ['providers/key', 'providers/disconnect', 'providers/connect']
const KEY_REPLIES: Record<string, Row> = {
  'providers/key': { ok: true, source: 'system credential store', present: true },
  'providers/disconnect': { ok: true, removed: true },
  'providers/connect': { ok: true, state: 'connected', reason: null },
}

const REVIEW_WRITES = [
  'escalations/resolve',
  'plan-changes/decide',
  'learnings/decide',
  'review/bulk',
  'review/bulk/undo',
]

const CONTROL_WRITES = [
  'queue/start',
  'queue/pause',
  'queue/stop',
  'stop',
  'tasks/action',
  'tasks/dispatch',
  'tasks/abort',
]

const queueView = (state: Record<string, unknown>) => ({
  host: null,
  startedAt: null,
  milestoneId: null,
  branch: null,
  concurrency: 1,
  resumeAt: null,
  holding: [],
  activeRuns: [],
  pausedRuns: [],
  ...state,
})

function controlReply(
  state: { queue: Record<string, unknown> },
  path: string,
  input: Record<string, unknown>,
) {
  if (path === 'queue/start') state.queue = { running: true, state: 'running' }
  if (path === 'queue/pause')
    state.queue = { running: true, state: input.resume ? 'running' : 'paused_owner' }
  if (path === 'queue/stop') state.queue = { running: true, state: 'stopping' }
  if (path.startsWith('queue/')) return { ok: true, queue: queueView(state.queue) }
  if (path === 'stop') return { ok: true, active: true, taskId: input.taskId ?? null }
  const task = { id: input.taskId, title: 'Task', status: 'in_progress' }
  if (path === 'tasks/action') return { ok: true, task }
  if (path === 'tasks/abort')
    return { ok: true, taskId: input.taskId, status: 'aborted', message: 'Run aborted.' }
  const run = {
    runId: 'run-1',
    taskId: input.taskId,
    status: 'running',
    engine: 'codex',
    model: null,
    startedAt: new Date().toISOString(),
    endedAt: null,
  }
  return { ok: true, run }
}

const MOVED_WRITES = [
  'worktrees/action',
  'inbox',
  'tasks/release',
  'triage/evaluate',
  'triage/config',
  'style/decide',
  'digest/undo',
  'digest/seen',
  'providers/refresh',
  'benchmarks/run',
]

// The agent Core reports as live; the browser only ever sees agentRef of this key.
export const liveAgent = 'sensitive-session/task-87'
const at = new Date().toISOString()
const digestEntry = {
  id: 'dig-1',
  at,
  kind: 'lesson',
  ref: 'lesson-1',
  taskId: 'task-87',
  summary: 'Lesson saved.',
  decision: 'approved',
  decider: { name: 'internal-person' },
  undo: { status: 'available', before: 'contract text', restores: 'The approval of lesson-1' },
}

type Row = Record<string, unknown>
type Moved = { status: number; code: string; message: string }
type MovedState = { moved: string[]; movedRefuse: Record<string, Moved>; inbox: Row[] }

function movedWrite(state: MovedState, path: string, input: Row) {
  const refusal = state.movedRefuse[path]
  if (refusal) return { status: refusal.status, body: { ok: false, code: refusal.code, error: refusal.message } }
  if (path === 'worktrees/action') {
    return { status: 200, body: { ok: true, message: input.action + ' ' + input.taskId + ' done.' } }
  }
  if (path === 'inbox') {
    const message = { id: 'msg-' + (state.inbox.length + 1), at, from: 'owner', text: input.text,
      deliveredAt: null, deliveredStep: null, via: null, internal: 'x' }
    state.inbox.push(message)
    return { status: 200, body: { ok: true, message } }
  }
  if (path === 'tasks/release') {
    const change = { id: 'plan-9', status: 'approved', taskId: input.taskId, change: {}, reason: 'why',
      createdAt: at }
    return { status: 200, body: { ok: true, change, message: input.taskId + ' released.' } }
  }
  if (path === 'triage/evaluate') {
    const reply = { ok: true, escalationId: input.escalationId, provider: 'codex-cli', model: 'gpt-5.2',
      source: 'deterministic', latencyMs: 12, classification: 'AUTO_RESOLVE', reasoning: 'Additive.',
      autoPatchApplied: false, humanCard: { secret: 'internal-card' } }
    return { status: 200, body: reply }
  }
  if (path === 'triage/config') {
    const config = { autoTriageEnabled: input.autoTriageEnabled, riskThreshold: input.riskThreshold ?? 'safe_contracts_only',
      model: 'gpt-5.2', extra: 'internal' }
    return { status: 200, body: { ok: true, config } }
  }
  if (path === 'style/decide') {
    const decisions = [{ rule: input.rule, before: 'contract text' }]
    return { status: 200, body: { ok: true, decisions, message: input.rule + ': follow ' + input.follow + '.' } }
  }
  if (path === 'digest/undo') {
    const undo = { status: 'undone', before: 'contract text', restores: 'The approval of lesson-1', undoneAt: at }
    const entry = { ...digestEntry, undo }
    return { status: 200, body: { ok: true, entry, message: 'Undid ' + input.id + '.' } }
  }
  if (path === 'digest/seen') {
    return { status: 200, body: { ok: true, marked: input.ids === 'all' ? 2 : (input.ids as string[]).length } }
  }
  if (path === 'providers/refresh') {
    const models = [{ id: 'gpt-5.2', label: 'GPT 5.2', efforts: ['low', 'high'], tier: null, locked: false }]
    const provider = { id: 'codex-cli', family: 'codex', label: 'Codex', via: null, state: 'connected',
      expiresAt: null, models, fetchedAt: at, error: undefined }
    const envKey = { id: 'openai-api', family: 'openai', label: 'OpenAI API', via: null, state: 'connected',
      expiresAt: null, keySource: 'environment', models: [], fetchedAt: at, error: undefined }
    return { status: 200, body: { ok: true, providers: [provider, envKey] } }
  }
  const report = { version: '1', timestamp: at, summary: { secret: 'internal-only' }, measures: {}, scenarios: [] }
  return { status: 200, body: { ok: true, report } }
}

type ReviewState = {
  tasks: Row[]
  escalations: Row[]
  changes: Row[]
  learnings: Row[]
  batches: { id: string; refs: string[]; undone: boolean }[]
}

const refused = { status: 400, body: {} }

function setStatus(rows: Row[], id: unknown, status: string) {
  const row = rows.find((r) => r.id === id)
  if (row) row.status = status
  return row
}

function reviewWrite(state: ReviewState, path: string, input: Row) {
  const status = input.decision === 'approve' ? 'approved' : 'rejected'
  if (path === 'escalations/resolve') {
    const row = state.escalations.find((e) => e.id === input.escalationId)
    if (!row || row.status !== 'pending_review') return refused
    if (row.seen !== input.seen) return { status: 409, body: {} }
    row.status = status === 'approved' ? 'resolved' : 'dismissed'
    const task = state.tasks.find((t) => t.id === row.taskId)
    if (task && status === 'approved') task.status = 'pending'
    const unblockedTaskId = task && status === 'approved' ? row.taskId : null
    return { status: 200, body: { ok: true, message: 'Resolved.', unblockedTaskId } }
  }
  if (path === 'plan-changes/decide' || path === 'learnings/decide') {
    const rows = path === 'learnings/decide' ? state.learnings : state.changes
    const row = rows.find((r) => r.id === input.id)
    if (!row || row.status !== 'proposed' || row.seen !== input.seen) return refused
    row.status = status
    const key = path === 'learnings/decide' ? 'learning' : 'change'
    return { status: 200, body: { ok: true, [key]: row, message: input.id + ' ' + status + '.' } }
  }
  if (path === 'review/bulk') {
    const ids = input.ids as string[]
    const refs = ids.filter((id) => setStatus(state.learnings, id, 'approved') ??
      setStatus(state.changes, id, 'approved'))
    const id = 'batch-' + (state.batches.length + 1)
    if (refs.length) state.batches.push({ id, refs, undone: false })
    const undoUntil = new Date(Date.now() + 600000).toISOString()
    const body = {
      ok: true,
      batchId: refs.length ? id : null,
      approved: refs,
      skipped: ids.filter((i) => !refs.includes(i)).map((i) => ({ id: i, reason: 'Not pending.' })),
      undoUntil: refs.length ? undoUntil : null,
    }
    return { status: 200, body }
  }
  const batch = state.batches.find((b) => b.id === input.batchId)
  if (!batch) return { status: 404, body: {} }
  if (batch.undone) return { status: 409, body: {} }
  batch.undone = true
  for (const ref of batch.refs) {
    setStatus(state.learnings, ref, 'proposed')
    setStatus(state.changes, ref, 'proposed')
  }
  return { status: 200, body: { ok: true, reverted: batch.refs, failed: [] } }
}

function inspectorReplies(query: URLSearchParams, at: string) {
  const taskId = query.get('taskId')
  const scoreId = query.get('id')
  const runId = query.get('run')
  const branch = query.get('branch')
  const run = {
    taskId: 'task-87', status: 'running', engine: 'codex', model: 'gpt-5.2',
    branch: null, worktreeDir: '.', command: 'verify', startedAt: at, endedAt: null,
    durationMs: null, exitCode: null, timedOut: false, logBytes: 12, error: null, usage: null,
  }
  const tree = {
    head: 'abc123', isAgentWorktree: true, taskStatus: null, mergeEligible: false,
    mergeBlockedReason: null, removeBlockedReason: null, agent: null, provider: null, model: null, filesChanged: 1,
    aheadOfDev: 0, baseBranch: 'dev', gitError: null, state: 'working',
  }
  const recorded = runId === 'run-87' || runId === 'run-older'
  return {
    'scorecard/task': {
      task: {
        taskId: scoreId,
        milestoneId: 'm2',
        doer: { role: 'backend', model: null, lane: null },
        attempts: scoreId === run.taskId ? [{ at, pass: false, class: 'fail' }] : [],
        firstTry: scoreId === run.taskId ? false : null,
        attemptsToPass: null,
        violations: {},
        tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, fresh: 0 },
        costUsd: null,
        shape: { issues: 0, byKind: {} },
        lines: null,
        findings: {},
        fixedBy: [],
      },
    },
    'tasks/runs': {
      runs: taskId === run.taskId ? [
        { ...run, runId: 'run-87' },
        { ...run, runId: 'run-older', status: 'completed', model: 'gpt-4.1' },
      ] : [],
    },
    'tasks/logs': {
      taskId, runId: 'run-87', status: 'running', totalBytes: 12, log: 'runner stdout', truncated: false,
    },
    'runs/transcript': {
      runId, taskId: recorded ? run.taskId : runId, events: recorded ? 2 : 0,
      text: recorded ? '[00:00] start\n[00:04] says: ' + (runId === 'run-87' ? 'Checking IDs' : 'Earlier attempt') : '',
    },
    'transcripts/lane': {
      events: [{ v: 2, seq: 1, at, step: 1, kind: 'say', text: 'Checking the branch' }],
    },
    'tasks/changes': {
      taskId, scope: 'branch', base: 'dev', bookkeepingHidden: 0,
      files: [{ path: 'ids.ts', added: 1, removed: 1, status: 'M' }],
      diff: query.get('full') === 'true' ? '@@ -1 +1 @@\n-oldId\n+checkedId' : undefined,
    },
    worktrees: {
      baseBranch: 'dev',
      worktrees: [
        { ...tree, path: 'task', branch: 'agent/task-87', taskId: 'task-87', taskStatus: 'in_progress' },
        {
          ...tree, path: 'done', branch: 'agent/task-86', taskId: 'task-86',
          taskStatus: 'completed', state: 'ready',
        },
        { ...tree, path: 'scratch', branch: 'feature/notes', isAgentWorktree: false },
      ],
    },
    'worktrees/diff': {
      taskId, branch: branch ?? 'agent/' + taskId, hasChanges: true, filesChanged: ['notes.md'],
      bookkeepingHidden: 0, diff: branch ? '+branch notes' : '+task notes',
    },
  }
}

// Written the way nativ stores them: plain sentences about a small online shop, checked by advice.test.mjs.
export const shopExplanation = {
  question: 'Should the online shop keep taking orders while the new prices are checked?',
  yesEffect: 'Customers keep ordering at the current prices, and orders ship as usual.',
  noEffect: 'New orders wait until the prices are checked, so customers may wait longer.',
  yesLabel: 'Continue',
  noLabel: 'Wait',
  riskLevel: 'low',
  riskReason: 'A wrong price can be refunded to the customer.',
  reversible: 'yes',
  reversibleNote: 'The shop can stop taking orders again at any time.',
  advice: 'yes',
  adviceReason: 'The last price checks passed.',
}

export const fixtureExplanations = [shopExplanation]

// The saved explanation Core returns for a record, or its none and stale states.
function explanationItem(
  saved: 'none' | 'stale' | undefined,
  id: string,
  at: string,
  risk: 'low' | 'high',
) {
  const base = { id, pending: false, failure: null }
  if (saved) return { ...base, state: saved, explanation: null, author: null }
  const explanation = { ...shopExplanation, riskLevel: risk }
  return { ...base, state: 'current', explanation, author: { role: 'pm', from: 'review', savedAt: at } }
}

export async function fixture(options: Options = {}) {
  const key = randomBytes(32).toString('hex')
  const expectedCookie = 'nativ_studio_key=' + key
  const at = new Date().toISOString()
  const current = { provider: 'codex-cli', model: 'gpt-5.2', effort: 'high' }
  const tasks = [
    {
      id: 'task-87',
      assignedSubagent: 'backend',
      status: 'in_progress',
      title: 'Validate worktree IDs',
    },
    {
      id: 'task-88',
      assignedSubagent: 'frontend',
      status: 'in_progress',
      title: 'Show escalation notes',
    },
    {
      id: 'task-89',
      assignedSubagent: 'qa',
      status: 'blocked',
      title: 'Stabilize worker tests',
      notes: 'Three checks timed out under full load.',
    },
    {
      id: 'task-90',
      assignedSubagent: 'backend',
      status: 'pending',
      title: 'Add dev link CLI',
      dependencies: ['task-87'],
      isAvailable: false,
    },
    { id: 'task-86', assignedSubagent: 'documenter', status: 'completed', title: 'Write the changelog' },
  ]
  const later = [
    {
      id: 'task-91',
      assignedSubagent: 'backend',
      status: 'blocked',
      title: 'Migrate pairing store',
      notes: 'Waiting for the storage owner.',
    },
  ]
  const state = {
    project: 'nativ',
    current,
    tasks,
    later,
    offline: false,
    human: true,
    writes: 0,
    numeric: {
      queue: { concurrency: 2 },
      checks: { timeoutSeconds: 120, fullSuiteGateSeconds: 900, archiveSuiteMinutes: 30 },
      review: { timeoutSeconds: 120 },
      benchmarks: { minRate: 5, fewTasks: 10 },
      activity: { retainDays: 14, retainMegabytes: 100 },
    } as Record<string, Record<string, number>>,
    home: { tiles: ['agents', 'feed'], density: 'comfortable' },
    unauthorizedWrites: 0,
    lostResponse: false,
    version: options.version ?? STUDIO_API_VERSION,
    omitVersion: options.omitVersion ?? false,
    broken: options.broken,
    hang: options.hang ?? [],
    // Query strings the settings read arrived with, in order.
    settingsQueries: [] as string[],
    failing: new Set<string>(),
    startedAt: at,
    // Key writes that reached Core, by path only, so no key is kept in the fixture.
    keyWrites: [] as string[],
    // Lines the terminal printed, and the clock the code window reads.
    terminal: [] as string[],
    clock: Date.now(),
    proofReads: 0,
    // Tasks whose acceptance map holds a review criterion, and the style rules still waiting.
    reviewTasks: [] as string[],
    // Plain outcome the team wrote per task id, and for the active milestone; absent by default.
    outcomes: {} as Record<string, { expectedAt?: string; problem?: string }>,
    milestoneOutcome: null as { expectedAt?: string } | null,
    styleDecisions: [] as Record<string, unknown>[],
    // Explanation state per request record id; a record not listed has a current explanation.
    explanations: {} as Record<string, 'none' | 'stale'>,
    // The risk of every saved explanation; a high one asks for confirmation before it is sent.
    risk: 'low' as 'low' | 'high',
    // Explanation requests that reached Core as 'kind id', and report reads as query strings.
    explanationAsks: [] as string[],
    reportQueries: [] as string[],
    breakdownQueries: [] as string[],
    detailReads: [] as string[],
    // Extra raw Core lanes and events, in the shapes the activity feed returns.
    lanes: [] as Record<string, unknown>[],
    events: [] as Record<string, unknown>[],
    // Review writes that reached Core, as 'path' strings, in order.
    forwarded: [] as string[],
    // Queue and task control: what Core holds, and the writes it received as 'path body'.
    queue: { running: false, state: 'stopped' } as Record<string, unknown>,
    runs: [] as { taskId: string }[],
    controls: [] as string[],
    // Core's refusal for a control path, as status and message.
    refuse: {} as Record<string, { status: number; message: string }>,
    // Control paths whose Core error body is not JSON.
    unreadable: [] as string[],
    batches: [] as { id: string; refs: string[]; undone: boolean }[],
    decisions: [] as { task: string; criterion: string; result: string; note?: string }[],
    proof: {
      attempt: '2026-12-21T10_00_00.000Z',
      criteria: [
        {
          id: 'AC-01',
          text: 'Owners can pass manual evidence',
          outcome: 'stale',
          reason: 'The code changed since the decision; decide again.',
          stale: true,
          manualReview: true,
          artifacts: [],
        },
        {
          id: 'AC-02',
          text: 'The login check stays green',
          outcome: 'stale',
          reason: 'The code changed since it ran; verify again.',
          stale: true,
          manualReview: false,
          artifacts: [],
        },
      ] as Record<string, unknown>[],
    },
    changes: [] as Record<string, unknown>[],
    learnings: [] as Record<string, unknown>[],
    // Moved-job writes that reached Core as 'path body', refusals by path, and replies held back.
    moved: [] as string[],
    movedRefuse: {} as Record<string, Moved>,
    slow: {} as Record<string, number>,
    inbox: [] as Row[],
    escalations: [
      {
        id: 'esc-1',
        taskId: 'task-89',
        type: 'schema_flaw',
        classification: 'AUTO_RESOLVE',
        status: 'pending_review',
        timestamp: at,
        summary: 'The proposed change needs owner review.',
        seen: 'esc-stamp-1',
      },
    ],
  }
  const roles = () => ({
    worker: state.current,
    documenter: { provider: 'claude-cli', model: 'sonnet', effort: null },
  })
  // A broken route drops a required field so the shared schema rejects it.
  const shape = (route: string) => (state.broken === route ? { ok: 'broken' } : {})
  const source = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (state.offline) {
      res.writeHead(503).end('{}')
      return
    }
    const human = state.human && req.headers.cookie === expectedCookie
    const url = new URL(req.url!, 'http://127.0.0.1')
    const path = url.pathname.replace('/api/pipeline/', '')
    if (req.method === 'PUT' && path === 'settings' && human) {
      const buffers = []
      for await (const chunk of req) buffers.push(chunk)
      const patch = JSON.parse(Buffer.concat(buffers).toString()).settings
      state.writes++
      if (patch.roles) state.current = patch.roles.worker
      else {
        for (const [group, values] of Object.entries(patch)) Object.assign(state.numeric[group], values)
      }
      if (state.lostResponse) {
        res.destroy()
        return
      }
      res.end(JSON.stringify({ ok: true, settings: { ...state.numeric, roles: roles() }, ...shape('settings') }))
      return
    }
    if (req.method === 'PUT' && path === 'studio/home' && human) {
      const buffers = []
      for await (const chunk of req) buffers.push(chunk)
      state.home = JSON.parse(Buffer.concat(buffers).toString())
      state.writes++
      res.end(JSON.stringify({ ok: true, ...state.home }))
      return
    }
    if (req.method === 'GET' && path === 'explanations') {
      const ids = (url.searchParams.get('ids') ?? '').split(',')
      const explanations = ids.map((id) => explanationItem(state.explanations[id], id, at, state.risk))
      res.end(JSON.stringify({ ok: true, kind: url.searchParams.get('kind'), explanations }))
      return
    }
    if (req.method === 'POST' && path === 'explanations/request' && human) {
      const buffers = []
      for await (const chunk of req) buffers.push(chunk)
      const input = JSON.parse(Buffer.concat(buffers).toString())
      state.explanationAsks.push(input.kind + ' ' + input.id)
      res.end(JSON.stringify({ ok: true, status: 'queued', kind: input.kind, id: input.id }))
      return
    }
    if (req.method === 'POST' && path === 'proofs/decide' && human) {
      const buffers = []
      for await (const chunk of req) buffers.push(chunk)
      const input = JSON.parse(Buffer.concat(buffers).toString())
      const item = state.proof.criteria.find((c) => c.id === input.criterion)
      if (!item?.manualReview) {
        res.writeHead(400).end('{}')
        return
      }
      state.decisions.push(input)
      Object.assign(item, {
        outcome: input.result === 'pass' ? 'passed' : 'failed',
        stale: false,
        reason: input.note ?? null,
      })
      res.end(JSON.stringify({ ok: true, ...input, message: 'Decision recorded.' }))
      return
    }
    if (req.method === 'POST' && human && KEY_WRITES.includes(path)) {
      const buffers = []
      for await (const chunk of req) buffers.push(chunk)
      const input = JSON.parse(Buffer.concat(buffers).toString())
      state.keyWrites.push(path)
      const reply = options.keyRoute
        ? await options.keyRoute(path, input)
        : { status: 200, body: KEY_REPLIES[path] }
      res.writeHead(reply.status).end(JSON.stringify(reply.body))
      return
    }
    if (req.method === 'POST' && human && REVIEW_WRITES.includes(path)) {
      const buffers = []
      for await (const chunk of req) buffers.push(chunk)
      const input = JSON.parse(Buffer.concat(buffers).toString())
      state.forwarded.push(path)
      const reply = reviewWrite(state, path, input)
      if (state.lostResponse) {
        res.destroy()
        return
      }
      res.writeHead(reply.status).end(JSON.stringify(reply.body))
      return
    }
    if (req.method === 'POST' && human && CONTROL_WRITES.includes(path)) {
      const buffers = []
      for await (const chunk of req) buffers.push(chunk)
      const input = JSON.parse(Buffer.concat(buffers).toString())
      state.controls.push(path + ' ' + JSON.stringify(input))
      if (state.unreadable.includes(path)) {
        res.writeHead(500).end('<html>boom</html>')
        return
      }
      const refusal = state.refuse[path]
      if (refusal) {
        res.writeHead(refusal.status).end(JSON.stringify({ ok: false, error: refusal.message }))
        return
      }
      res.end(JSON.stringify(controlReply(state, path, input)))
      return
    }
    if (req.method === 'POST' && human && MOVED_WRITES.includes(path)) {
      const buffers = []
      for await (const chunk of req) buffers.push(chunk)
      const input = JSON.parse(Buffer.concat(buffers).toString())
      state.moved.push(path + ' ' + JSON.stringify(input))
      // A held reply never answers, so the host's own limit is what ends the request.
      if (state.hang.includes(path)) return
      await new Promise((resolve) => setTimeout(resolve, state.slow[path] ?? 0))
      const reply = movedWrite(state, path, input)
      res.writeHead(reply.status).end(JSON.stringify(reply.body))
      return
    }
    if (req.method === 'GET' && state.failing.has(path)) {
      res.writeHead(500).end('{}')
      return
    }
    // Held open without a reply; closeAllConnections on close ends it.
    if (req.method === 'GET' && state.hang.includes(path)) return
    if (req.method === 'GET' && path === 'settings') state.settingsQueries.push(url.search)
    if (req.method === 'GET' && path === 'report') state.reportQueries.push(url.search)
    if (req.method === 'GET' && path === 'usage/breakdown') state.breakdownQueries.push(url.search)
    if (req.method !== 'GET') state.unauthorizedWrites++
    if (path === 'proofs/artifact' && human) {
      const file = url.searchParams.get('file')
      const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
      // An unreadable recording exercises the download fallback.
      res.end(file === 'screen.png' ? Buffer.from(pixel, 'base64') : '[]')
      return
    }
    if (path === 'proofs') state.proofReads++
    if (path === 'version') {
      if (state.omitVersion) {
        res.writeHead(404).end('{}')
        return
      }
      res.end(JSON.stringify({ ok: true, api: state.version, core: '0.0.0-test' }))
      return
    }
    const details = inspectorReplies(url.searchParams, at)
    if (path === 'tasks/runs' && url.searchParams.has('activeOnly')) {
      res.end(JSON.stringify({ ok: true, runs: state.runs }))
      return
    }
    if (Object.hasOwn(details, path)) state.detailReads.push(path + url.search)
    const routes: Record<string, unknown> = {
      ...details,
      'studio/home': state.home,
      agents: {
        agents: [
          {
            key: liveAgent, role: 'worker', taskId: 'task-87', runId: 'run-87', provider: 'codex-cli',
            model: 'gpt-5.2', effort: 'high', state: 'working', step: 3, doing: 'Editing files',
            stats: { tasks: 1, firstTryRate: null, costUsd: null, runs: 1 }, secret: 'internal-only',
          },
        ],
        notRecorded: 0,
      },
      inbox: { messages: state.inbox, agentStep: 0 },
      risk: {
        version: 1, ids: ['task-87'], base: 'dev', note: null, generatedAt: at,
        tasks: [{ id: 'task-87', title: 'Validate worktree IDs', status: 'in_progress' }],
        summary: { high: 0, medium: 1, low: 0 },
        files: [{ path: 'ids.ts', score: 2, level: 'medium', tasks: ['task-87'], added: 1, removed: 1,
          reasons: [{ text: 'Changes how the IDs are checked.', internal: 'risk reason' }] }],
      },
      digest: { entries: [digestEntry], unread: 1 },
      status: {
        pipeline: {
          version: '3.10.0', contracts: { api_contracts: true },
          styleDecisions: state.styleDecisions,
          milestones: { total: 3, completed: 1, inProgress: 1, pending: 1 },
          tasks: { total: 7, completed: 1, inProgress: 3, pending: 2, blocked: 1, dropped: 0,
            progressPercentage: 14 },
          telemetry: { totalTokens: 1, estimatedCostUsd: 0.1, actualSpendUsd: null, cacheReadTokens: 0,
            cacheCreationTokens: 0, thinkingTokens: 0, cacheHitRate: null, totalTasksTracked: 1,
            passRate: 1, circuitBreakerTrips: 0 },
        },
      },
      'triage/status': {
        provider: 'codex-cli', model: 'gpt-5.2', autoTriageEnabled: false,
        riskThreshold: 'safe_contracts_only', hasApiKey: false,
        stats: { totalEvaluated: 0, autoResolved: 0, escalatedToHuman: 0 },
      },
      usage: {
        usage: { windowStart: null, freshTokens: 0, observedLimit: null, share: null, basis: 'not-measured',
          lastHitAt: null },
        resetsAt: null,
      },
      'usage/breakdown': {
        ok: true,
        breakdown: {
          period: 'this-week', from: '2026-12-21', to: '2026-12-26',
          total: { inputTokens: 12, outputTokens: 4, estimateUsd: 1.5, unpricedRecords: 1, records: 2,
            cacheRead: 99, rawPrompt: 'private prompt' },
          days: [{ day: '2026-12-25', inputTokens: 12, outputTokens: 4, estimateUsd: 1.5, unpricedRecords: 1,
            records: 2 }],
          models: [{ model: 'claude-x', inputTokens: 10, outputTokens: 4, estimateUsd: 1.5, unpricedRecords: 0,
            records: 1 }, { model: null, inputTokens: 2, outputTokens: 0, estimateUsd: null, unpricedRecords: 1,
            records: 1 }],
          roles: [{ role: null, inputTokens: 12, outputTokens: 4, estimateUsd: 1.5, unpricedRecords: 1,
            records: 2 }],
        },
      },
      'studio/home/stats': {
        spend: { weekUsd: 1.5, highestDay: { day: '2026-12-25', usd: 1.5 }, unpricedEvents: 0,
          days: [{ day: '2026-12-25', usd: 1.5 }] },
        mix: { since: at, providers: [{ provider: 'codex-cli', steps: 4, share: 1 }], notRecorded: 0 },
      },
      'telemetry/detailed': {
        summary: {
          projectName: 'nativ', tasksTracked: 1, totalTasksCompleted: 1, totalDurationMs: 1000,
          estimated: { totalTokens: 1, costUsd: 0.1 },
          actual: { turns: 1, inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0,
            thinkingTokens: 0, spendUsd: null, unpricedRuns: 0, cacheHitRate: null, cacheSavingsUsd: null,
            rawPrompt: 'private prompt' },
          byModel: [], verification: { passRate: 1, runs: 1, passed: 1 }, circuitBreakerTrips: 0,
        },
        taskBreakdowns: [{ taskId: 'task-87', tokens: 1 }],
      },
      benchmarks: { report: { version: '1', timestamp: at, summary: { secret: 'internal-only' } } },
      'benchmarks/summary': {
        measures: [{ id: 'speed', value: 0.8, target: 0.9, last: 0.7, verdict: 'below', checked: 5, needed: 2, raw: 'internal' }],
        rows: [{ label: 'Speed', passed: 4, total: 5, rate: 0.8, medianWallMs: 1200, raw: 'internal' }],
        notRecorded: 0,
        trend: [{ milestoneId: 'm2', rate: 0.8 }],
        suggestion: null,
      },
      session: { human, ...shape('session') },
      queue: { queue: queueView(state.queue) },
      tasks: {
        projectName: state.project,
        overallStatus: 'in_progress',
        activeMilestoneId: 'm2',
        ...shape('tasks'),
        milestones: [
          {
            id: 'm1',
            name: 'Planning',
            status: 'completed',
            progressPercentage: 100,
            archived: {},
            tasks: [],
          },
          {
            id: 'm2',
            name: 'Private project access',
            status: 'in_progress',
            progressPercentage: 40,
            ...(state.milestoneOutcome ? { outcome: state.milestoneOutcome } : {}),
            tasks: tasks.map((t) => ({
              isAvailable: true,
              ...t,
              recommendedModel: state.current.model,
              verificationCommand: 'npm test',
              targetFiles: ['private/path'],
              description: 'internal-only',
              ...(state.reviewTasks.includes(t.id)
                ? { acceptanceMap: { criteria: { 'AC-01': { review: { by: 'owner' } } } } }
                : {}),
              ...(state.outcomes[t.id] ? { outcome: state.outcomes[t.id] } : {}),
            })),
          },
          {
            id: 'm3',
            name: 'Release hardening',
            status: 'in_progress',
            progressPercentage: 0,
            tasks: later.map((t) => ({
              isAvailable: true,
              ...t,
              recommendedModel: state.current.model,
            })),
          },
        ],
      },
      attention: { cards: [], ...shape('attention') },
      report: {
        ok: true,
        report: {
          title: 'This week',
          from: '2026-12-21',
          to: '2026-12-26',
          results: [{ taskId: 'task-86', text: 'The changelog is written.', completedAt: at }],
          quality: { finished: 1, checked: 1, passed: 1, failed: 0, unchecked: 0,
            problems: { high: 0, medium: 0, low: 0 } },
          cost: { usd: 1.5, pricedRecords: 2, unpricedRecords: 0 },
          openRisks: [{ kind: 'blocked', taskId: 'task-89', text: 'Three checks timed out.' }],
          missing: [],
        },
      },
      escalations: { escalations: state.escalations, ...shape('escalations') },
      'plan-changes': { changes: state.changes, human, ...shape('plan-changes') },
      learnings: { learnings: state.learnings, ...shape('learnings') },
      activity: {
        ...shape('activity'),
        lanes: tasks
          .filter((t) => t.status === 'in_progress')
          .map((t) => ({
            id: 'sensitive-session/' + t.id,
            kind: 'subagent',
            status: 'active',
            role: t.assignedSubagent,
            task: { id: t.id },
            model: 'gpt-5.2',
            effort: 'high',
            startedAt: at,
            lastAt: at,
            last: { text: 'raw tool output' },
          }))
          .concat(state.lanes as never[]),
        events: [
          { kind: 'task', task: { id: 'task-87' }, data: { action: 'start' } },
          { kind: 'verify', task: { id: 'task-89' }, data: { pass: false } },
          { kind: 'queue', task: { id: 'task-89' }, data: { action: 'retry' } },
          { kind: 'tool', task: { id: 'task-87' }, data: { name: 'Edit', path: 'private/path' } },
        ]
          .map((e) => ({ ...e, at, lane: { id: 'sensitive-session/' + e.task.id, role: 'backend' } }))
          .concat(state.events as never[]),
      },
      proofs: { task: new URL(req.url!, 'http://127.0.0.1').searchParams.get('task'), ...state.proof },
      settings: {
        settings: { ...state.numeric, roles: roles(), unrelated: 'internal-only' },
        defaults: {},
        issues: [],
        ...shape('settings'),
      },
      providers: {
        providers: [
          {
            id: 'codex-cli',
            family: 'codex',
            label: 'Codex',
            via: null,
            state: 'connected',
            expiresAt: null,
            fetchedAt: at,
            models: [
              { id: 'gpt-5.2', label: 'GPT 5.2', efforts: ['low', 'high'], tier: null, locked: false },
              { id: 'private-locked', label: 'Locked', efforts: ['low'], tier: null, locked: true },
            ],
          },
          {
            id: 'claude-cli',
            family: 'claude',
            label: 'Claude',
            via: null,
            state: 'connected',
            expiresAt: null,
            fetchedAt: at,
            models: [
              { id: 'sonnet', label: 'Sonnet', efforts: ['medium', 'high'], tier: null, locked: false },
            ],
          },
        ],
        ...shape('providers'),
      },
    }
    if (!routes[path]) {
      res.writeHead(404).end('{}')
      return
    }
    res.end(JSON.stringify({ ok: true, ...(routes[path] as object) }))
  })
  const port = await listen(source)
  const core = new Core(port, state.project)
  const grant = await core.authorize('http://127.0.0.1:' + port + '/?key=' + key)
  const dist = fileURLToPath(new URL('../dist/', import.meta.url))
  const confirm = new Confirm(
    (line) => state.terminal.push(line),
    () => state.clock,
  )
  const limits = { ...DEFAULT_LIMITS, ...options.limits }
  const start = () =>
    studioHost({ core, sessions, dist, confirm: options.noTerminal ? undefined : confirm, limits })
  let sessions = new Sessions()
  let server = start()
  const hostPort = await listen(server)
  const address = 'http://127.0.0.1:' + hostPort
  const stopHost = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  return {
    state,
    address,
    get sessions() {
      return sessions
    },
    core,
    // Where Core answers on its own, and the cookie that proves the owner to it.
    coreAddress: 'http://127.0.0.1:' + port + '/api/pipeline/',
    coreCookie: expectedCookie,
    issueLink: (owner = false) =>
      address + '/api/open?token=' + sessions.issueLink(owner ? grant : undefined),
    stopHost,
    // A restarted host keeps Core but forgets every signed-in session.
    restartHost: async () => {
      await stopHost()
      sessions = new Sessions()
      server = start()
      await listen(server, hostPort)
    },
    close: () => {
      for (const s of [server, source]) {
        s.close()
        s.closeAllConnections()
      }
    },
  }
}

const stamp = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()

/** Raw Core lanes and events, shaped like the activity feed, for runs that already stopped. */
export function finishedActivity() {
  const lane = (id: string, task: string, model: string | null, minutes: number) => ({
    id,
    kind: 'runner',
    status: 'stopped',
    role: 'backend',
    model,
    effort: model ? 'low' : null,
    startedAt: stamp(minutes + 5),
    lastAt: stamp(minutes),
    task: { id: task },
  })
  const run = (id: string, task: string, status: string, minutes: number) => ({
    kind: 'run',
    at: stamp(minutes),
    lane: { id, role: 'backend' },
    task: { id: task, via: 'env' },
    data: { runId: 'run-' + id, status, engine: 'codex' },
  })
  const verdict = (id: string, criterion: string, result: string, minutes: number, role?: string) => ({
    kind: 'verdict',
    at: stamp(minutes),
    lane: { id, ...(role ? { role } : {}) },
    task: { id: 'task-86', via: 'command' },
    data: { result, findings: { high: 0, medium: 0, low: 0 }, criterion },
  })
  return {
    lanes: [
      lane('sensitive-done', 'task-86', 'gpt-4.1', 30),
      lane('sensitive-aborted', 'task-89', null, 20),
      lane('sensitive-stop', 'task-91', 'gpt-4.1-mini', 10),
    ],
    events: [
      run('sensitive-done', 'task-86', 'completed', 30),
      run('sensitive-aborted', 'task-89', 'aborted', 20),
      {
        kind: 'agent',
        at: stamp(10),
        lane: { id: 'sensitive-stop', role: 'backend' },
        task: { id: 'task-91', via: 'env' },
        data: { phase: 'stop' },
      },
      verdict('cli:terminal', 'AC-01', 'pass', 8),
      verdict('cli:worker-7', 'AC-02', 'fail', 6),
      verdict('sensitive-verifier', 'AC-03', 'pass', 4, 'verifier'),
    ],
  }
}
