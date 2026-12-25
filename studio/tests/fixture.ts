import { createServer, type Server } from 'node:http'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { STUDIO_API_VERSION } from '../../src/modules/studio-api/index.ts'
import { Core } from '../host/core.ts'
import { Pairing } from '../host/pairing.ts'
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

type Row = Record<string, unknown>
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
    mergeBlockedReason: null, agent: null, provider: null, model: null, filesChanged: 1,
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

export async function fixture(origin?: string, options: Options = {}) {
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
    proofReads: 0,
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
    if (req.method === 'GET' && state.failing.has(path)) {
      res.writeHead(500).end('{}')
      return
    }
    // Held open without a reply; closeAllConnections on close ends it.
    if (req.method === 'GET' && state.hang.includes(path)) return
    if (req.method === 'GET' && path === 'settings') state.settingsQueries.push(url.search)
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
            tasks: tasks.map((t) => ({
              isAvailable: true,
              ...t,
              recommendedModel: state.current.model,
              verificationCommand: 'npm test',
              targetFiles: ['private/path'],
              description: 'internal-only',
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
            state: 'connected',
            models: [
              { id: 'gpt-5.2', label: 'GPT 5.2', efforts: ['low', 'high'], locked: false },
              { id: 'private-locked', label: 'Locked', efforts: ['low'], locked: true },
            ],
          },
          {
            id: 'claude-cli',
            family: 'claude',
            label: 'Claude',
            state: 'connected',
            models: [
              { id: 'sonnet', label: 'Sonnet', efforts: ['medium', 'high'], locked: false },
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
  const push = {
    publicKey: 'test-key',
    send: async () => {
      /* All notifications stay local to the test. */
    },
  }
  const dist = fileURLToPath(new URL('../dist/', import.meta.url))
  const start = () => studioHost({ core, pairing, push, origin, dist })
  let pairing = new Pairing()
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
    get pairing() {
      return pairing
    },
    core,
    // Where Core answers on its own, and the cookie that proves the owner to it.
    coreAddress: 'http://127.0.0.1:' + port + '/api/pipeline/',
    coreCookie: expectedCookie,
    issue: (owner = false) => pairing.issue(owner ? grant : undefined),
    issueLink: (owner = false) => pairing.issueLink(owner ? grant : undefined),
    stopHost,
    // A restarted host keeps Core but forgets every paired device.
    restartHost: async () => {
      await stopHost()
      pairing = new Pairing()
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
