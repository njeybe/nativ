import assert from 'node:assert/strict';
import { QueueRunner, STOPPED_TWICE_REASON, sharesTarget } from '../dist/runner/queue-runner.js';
import { buildRunnerPrompt } from '../dist/runner/cli-config.js';
import { NOTIFY_EVENTS } from '../dist/core/notify.js';

console.log('--- Starting Queue Runner Tests ---');

const MIN = 60_000;

function task(id, files, deps = [], extra = {}) {
  return { id, title: id, status: 'pending', dependencies: deps, targetFiles: files, assignedSubagent: 'backend', ...extra };
}

/** A fake world: plan, supervisor, store and every side effect recorded. */
function world(milestones, opts = {}) {
  const w = { milestones, index: 0, clock: 0, log: [], notes: [], events: [], runs: new Map(), paused: [] };
  let state = { v: 1, state: 'starting', host: 'cli', pid: 1, startedAt: '', heartbeatAt: '',
    concurrency: opts.concurrency ?? 2, stopRequested: false, stopNow: false };
  let n = 0;
  const find = (id) => w.milestones.flatMap((m) => m.tasks).find((t) => t.id === id);
  w.find = find;
  w.state = () => state;
  w.supervisor = {
    async dispatch(o) { w.log.push(`dispatch ${o.taskId}`); w.runs.set(o.taskId, { taskId: o.taskId, status: 'running', opts: o }); return {}; },
    async resume(id) {
      const i = w.paused.findIndex((r) => r.taskId === id);
      if (i < 0) throw Object.assign(new Error('not paused'), { code: 'TASK_NOT_PAUSED' });
      w.paused.splice(i, 1);
      w.log.push(`resume ${id}`);
      w.runs.set(id, { taskId: id, status: 'running' });
      return {};
    },
    listPaused: () => [...w.paused],
    getRun: (id) => w.runs.get(id) ?? null,
    async abort(id) { w.log.push(`abort ${id}`); w.runs.get(id).status = 'aborted'; },
  };
  w.deps = {
    supervisor: w.supervisor,
    milestone: () => w.milestones[w.index] ?? null,
    store: {
      read: () => state,
      write: (p) => (state = { ...state, ...p }),
      release: () => { w.log.push('release'); state = { ...state, state: 'stopped' }; },
    },
    now: () => w.clock,
    newRunId: () => `r${++n}`,
    model: () => 'sonnet',
    claim: async (id, agent) => { w.log.push(`claim ${id} ${agent}`); find(id).status = 'in_progress'; },
    reclaim: async (id) => { w.log.push(`reclaim ${id}`); find(id).status = 'pending'; },
    block: async (id, reason) => { w.log.push(`block ${id} ${reason}`); find(id).status = 'blocked'; },
    refreshClaim: async (id) => { w.log.push(`refresh ${id}`); },
    merge: async (id) => {
      w.log.push(`merge ${id}`);
      const back = (opts.clash ?? {})[id];
      if (back) {
        find(id).status = back;
        return { merged: false, sentBack: true };
      }
      return { merged: !(opts.conflict ?? []).includes(id) };
    },
    branchGone: () => false,
    ensureBranch: (s, id) => ({ branch: `nativ/${id}`, worktreeDir: `/wt/${id}` }),
    check: opts.check ?? (async (m, ref, rounds) => { w.log.push(`check ${m.id}`); return { status: 'pass', summary: 'ok', fixRounds: rounds }; }),
    documenter: async (m) => { w.log.push(`docs ${m.id}`); return { status: 'skipped', reason: 'none' }; },
    archive: async (m) => { w.log.push(`archive ${m.id}`); w.index++; return { status: 'archived', pause: false }; },
    probe: opts.probe ?? (async () => true),
    notify: (event, key, summary) => w.notes.push({ event, key, summary }),
    event: (e) => w.events.push(e),
  };
  w.finish = (id, taskStatus = 'completed', runStatus = 'completed') => {
    find(id).status = taskStatus;
    w.runs.get(id).status = runStatus;
  };
  w.runner = new QueueRunner(w.deps);
  return w;
}

const active = (w) => [...w.runs.values()].filter((r) => r.status === 'running').map((r) => r.taskId);

// Parallel dispatch, shared targets, dependency waits for merge
{
  const m = { id: 'm1', name: 'One', tasks: [
    task('t1', ['src/a.ts']), task('t2', ['src/b.ts']), task('t3', ['src/a.ts']), task('t4', ['src/c.ts'], ['t1']),
  ] };
  const w = world([m]);
  await w.runner.tick();
  assert.deepEqual(active(w).sort(), ['t1', 't2'], 'two independent tasks run in parallel');
  assert.ok(w.log.includes('claim t1 run:r1'), 'claimed with run:<runId>');
  const opts = w.runs.get('t1').opts;
  assert.equal(opts.baseRef, 'nativ/m1');
  assert.equal(opts.verify, false);
  assert.equal(opts.autoMerge, false);
  assert.equal(opts.env.NATIV_AGENT_ID, 'run:r1');
  w.finish('t2');
  await w.runner.tick();
  assert.ok(!active(w).includes('t3'), 't3 shares a target with running t1');
  assert.ok(!active(w).includes('t4'), 't4 waits for t1');
  w.finish('t1');
  await w.runner.tick();
  assert.ok(w.log.indexOf('merge t1') < w.log.indexOf('dispatch t4'), 'dependency dispatched after merge');
  assert.deepEqual(active(w).sort(), ['t3', 't4']);
  assert.ok(sharesTarget(task('a', ['src/']), task('b', ['src/x.ts'])), 'folder target matches both ways');
}

// A merge conflict keeps dependants waiting and holds
{
  const m = { id: 'm1', name: 'One', tasks: [task('t1', ['a']), task('t2', ['b'], ['t1'])] };
  const w = world([m], { conflict: ['t1'], concurrency: 1 });
  await w.runner.tick();
  w.finish('t1');
  await w.runner.tick();
  assert.deepEqual(w.state().unmerged, ['t1']);
  assert.ok(!w.log.includes('dispatch t2'), 'dependency waits for its merge');
  assert.equal(w.state().state, 'holding');
  assert.deepEqual(w.state().holding, [{ taskId: 't1', why: 'merge_conflict' }]);
}

// A clash sends the task back to the agent: it runs again and is not an unmerged task
{
  const m = { id: 'm1', name: 'One', tasks: [task('t1', ['a']), task('t2', ['b'], ['t1'])] };
  const w = world([m], { clash: { t1: 'pending' }, concurrency: 1 });
  await w.runner.tick();
  w.finish('t1');
  await w.runner.tick();
  assert.equal(w.state().unmerged, undefined, 'a clash is not an unmerged task');
  assert.ok(w.events.some((e) => e.action === 'merge_clash' && e.taskId === 't1' && e.milestoneId === 'm1'));
  assert.ok(!w.events.some((e) => e.action === 'merge_conflict'), 'a clash is not a conflict');
  assert.equal(w.log.filter((l) => l === 'dispatch t1').length, 2, 'the agent gets the task again');
  assert.ok(!w.log.includes('dispatch t2'), 't2 still waits for t1');
  assert.equal(w.state().state, 'running');
}

// A task stopped once before a clash starts with a fresh count of stops
{
  const m = { id: 'm1', name: 'One', tasks: [task('t1', ['a'])] };
  const w = world([m], { clash: { t1: 'pending' } });
  await w.runner.tick();
  w.finish('t1', 'in_progress', 'failed');
  await w.runner.tick();
  assert.equal(w.state().resumed.t1, 1);
  w.finish('t1');
  await w.runner.tick();
  assert.equal(w.state().resumed.t1, undefined, 'the clash clears the stop count');
  w.finish('t1', 'in_progress', 'failed');
  await w.runner.tick();
  assert.ok(!w.log.some((l) => l.startsWith('block t1')), 'a stop after the clash is resumed, not blocked');
  assert.equal(w.state().resumed.t1, 1);
}

// A clash that blocks the task holds the queue on it
{
  const m = { id: 'm1', name: 'One', tasks: [task('t1', ['a'])] };
  const w = world([m], { clash: { t1: 'blocked' } });
  await w.runner.tick();
  w.finish('t1');
  await w.runner.tick();
  assert.equal(w.state().state, 'holding');
  assert.deepEqual(w.state().holding, [{ taskId: 't1', why: 'blocked' }]);
  assert.equal(w.state().unmerged, undefined, 'a blocked clash is not an unmerged task');
  assert.ok(w.events.some((e) => e.action === 'merge_clash' && e.taskId === 't1'));
}

// A worker that stops without completing is resumed once, then blocked
{
  const m = { id: 'm1', name: 'One', tasks: [task('t1', ['a'])] };
  const w = world([m]);
  await w.runner.tick();
  w.finish('t1', 'in_progress', 'failed');
  await w.runner.tick();
  assert.equal(w.log.filter((l) => l === 'dispatch t1').length, 2, 'resumed once');
  assert.equal(w.state().resumed.t1, 1);
  w.finish('t1', 'in_progress', 'completed');
  await w.runner.tick();
  assert.ok(w.log.includes(`block t1 ${STOPPED_TWICE_REASON}`), 'second stop blocks');
  assert.equal(w.state().state, 'holding');
  assert.deepEqual(w.state().holding, [{ taskId: 't1', why: 'blocked' }]);
  const holds = w.notes.filter((x) => x.event === 'queue_holding').length;
  await w.runner.tick();
  assert.equal(w.notes.filter((x) => x.event === 'queue_holding').length, holds, 'notified once per set');
}

// An aborted run is reclaimed and not dispatched again
{
  const m = { id: 'm1', name: 'One', tasks: [task('t1', ['a'])] };
  const w = world([m]);
  await w.runner.tick();
  w.finish('t1', 'in_progress', 'aborted');
  await w.runner.tick();
  assert.ok(w.log.includes('reclaim t1'));
  assert.deepEqual(w.state().aborted, ['t1']);
  assert.equal(w.log.filter((l) => l === 'dispatch t1').length, 1);
}

// Limit with a reset time; long resets notify; claims refresh; resume oldest first
{
  const m = { id: 'm1', name: 'One', tasks: [task('t1', ['a']), task('t2', ['b']), task('t3', ['c'])] };
  const w = world([m]);
  await w.runner.tick();
  const resetAt = 90 * MIN;
  w.runs.get('t1').status = 'paused';
  w.runs.get('t1').resumeAt = resetAt;
  w.paused.push({ taskId: 't1', pausedAt: '1' });
  await w.runner.tick();
  assert.equal(w.state().state, 'paused_limit');
  assert.equal(Date.parse(w.state().resumeAt), resetAt);
  assert.equal(w.notes.filter((x) => x.event === 'queue_paused').length, 1, 'long reset notifies');
  assert.ok(!w.log.includes('dispatch t3'), 'paused queue dispatches nothing');
  assert.ok(w.log.includes('refresh t1'), 'paused claim refreshed');
  w.clock = 10 * MIN;
  await w.runner.tick();
  assert.equal(w.log.filter((l) => l === 'refresh t1').length, 1, 'not refreshed within 30 minutes');
  w.clock = 31 * MIN;
  await w.runner.tick();
  assert.equal(w.log.filter((l) => l === 'refresh t1').length, 2);
  w.runs.get('t2').status = 'paused';
  w.paused.push({ taskId: 't2', pausedAt: '2' });
  await w.runner.tick();
  w.clock = resetAt;
  await w.runner.tick();
  assert.ok(w.log.indexOf('resume t1') < w.log.indexOf('resume t2'), 'oldest first');
  assert.equal(w.state().state, 'running');
  assert.ok(!w.log.some((l) => l.startsWith('block')), 'a pause never blocks');
  assert.equal(w.state().resumed, undefined, 'a pause is not a stop');
}

// Without a reset time: wait 20 minutes, probe, double on failure
{
  const answers = [false, false, true];
  const m = { id: 'm1', name: 'One', tasks: [task('t1', ['a'])] };
  const w = world([m], { probe: async () => answers.shift() });
  await w.runner.tick();
  w.runs.get('t1').status = 'paused';
  w.paused.push({ taskId: 't1', pausedAt: '1' });
  await w.runner.tick();
  assert.equal(Date.parse(w.state().resumeAt), 20 * MIN, 'first wait is 20 minutes');
  w.clock = 20 * MIN;
  await w.runner.tick();
  assert.equal(w.state().probeWaitMs, 40 * MIN, 'doubled');
  assert.equal(Date.parse(w.state().resumeAt), 60 * MIN);
  w.clock = 60 * MIN;
  await w.runner.tick();
  assert.equal(w.state().probeWaitMs, 80 * MIN);
  w.clock = 140 * MIN;
  await w.runner.tick();
  assert.equal(w.state().state, 'running');
  assert.equal(w.state().probeWaitMs, undefined, 'success resets the wait');
  assert.ok(w.log.includes('resume t1'));
}

// Check, documenter, archive, next milestone in order
{
  const m1 = { id: 'm1', name: 'One', tasks: [task('t1', ['a'])] };
  const m2 = { id: 'm2', name: 'Two', tasks: [task('t2', ['b'])] };
  const w = world([m1, m2]);
  await w.runner.tick();
  w.finish('t1');
  for (let i = 0; i < 3; i++) await w.runner.tick();
  const order = ['merge t1', 'check m1', 'docs m1', 'archive m1', 'dispatch t2'].map((l) => w.log.indexOf(l));
  assert.ok(order.every((i, k) => i >= 0 && (k === 0 || i > order[k - 1])), `order: ${w.log.join(' | ')}`);
  assert.ok(w.notes.some((x) => x.event === 'milestone_ready' && x.key === 'm1'));
  assert.ok(w.events.some((e) => e.action === 'archive' && e.milestoneId === 'm1'));
  w.finish('t2');
  for (let i = 0; i < 4; i++) await w.runner.tick();
  assert.ok(w.notes.some((x) => x.event === 'queue_done'));
  assert.ok(w.log.includes('release'));
}

// A second failed check holds check_failed
{
  let calls = 0;
  const m = { id: 'm1', name: 'One', tasks: [task('t1', ['a'])] };
  const w = world([m], {
    check: async (mm, ref, rounds) => {
      calls++;
      if (calls === 1) {
        mm.tasks.push(task('fix1', ['a']));
        return { status: 'fixing', added: ['fix1'], skipped: 0, fixRounds: rounds + 1 };
      }
      return { status: 'hold', reason: 'check_failed', fixRounds: rounds };
    },
  });
  await w.runner.tick();
  w.finish('t1');
  await w.runner.tick();
  await w.runner.tick();
  assert.ok(w.log.includes('dispatch fix1'), 'fix task dispatched');
  w.finish('fix1');
  await w.runner.tick();
  await w.runner.tick();
  assert.equal(calls, 2);
  assert.equal(w.state().fixRounds.m1, 1);
  assert.equal(w.state().state, 'holding');
  assert.deepEqual(w.state().holding, [{ taskId: 'm1', why: 'check_failed' }]);
  assert.ok(w.notes.some((x) => x.event === 'milestone_check_failed'));
  assert.ok(w.notes.some((x) => /failed twice/.test(x.summary ?? '')));
  await w.runner.tick();
  assert.equal(calls, 2, 'held, not checked again');
}

// A hold with a message notifies with that message and still stores check_failed
{
  const m = { id: 'm1', name: 'One', tasks: [task('t1', ['a'])] };
  const w = world([m], {
    check: async (mm, ref, rounds) => ({ status: 'hold', reason: 'roles.verifier.provider is bad', fixRounds: rounds }),
  });
  await w.runner.tick();
  w.finish('t1');
  await w.runner.tick();
  await w.runner.tick();
  assert.deepEqual(w.state().holding, [{ taskId: 'm1', why: 'check_failed' }]);
  const note = w.notes.find((x) => x.event === 'milestone_check_failed');
  assert.equal(note.summary, 'roles.verifier.provider is bad');
}

// Stop requests: wait for runs; stopNow aborts them
{
  const m = { id: 'm1', name: 'One', tasks: [task('t1', ['a']), task('t2', ['b'])] };
  const w = world([m]);
  await w.runner.tick();
  w.deps.store.write({ stopRequested: true });
  assert.equal(await w.runner.tick(), true, 'waits for active runs');
  assert.equal(w.state().state, 'stopping');
  w.deps.store.write({ stopNow: true });
  await w.runner.tick();
  assert.ok(w.log.includes('abort t1') && w.log.includes('abort t2'));
  assert.equal(await w.runner.tick(), false, 'released once no run is active');
  assert.ok(w.log.includes('reclaim t1'), 'aborted tasks reclaimed');
}

// A run with no milestone id fails loudly
{
  const w = world([{ id: 'm1', name: 'One', tasks: [task('t1', ['a'])] }]);
  const t = w.milestones[0].tasks[0];
  const bare = { ...w.state(), milestoneId: undefined };
  await assert.rejects(() => w.runner.dispatch(t, bare, false), /milestoneId/);
  await assert.rejects(() => w.runner.mergeTask('t1', bare), /milestoneId/);
}

// Notify events and the prompt sentence
for (const e of ['queue_paused', 'queue_holding', 'milestone_ready', 'milestone_check_failed', 'queue_done']) {
  assert.ok(NOTIFY_EVENTS.includes(e), `notify event ${e}`);
}
const prompt = buildRunnerPrompt({ id: 'task-9', title: 'X', description: '', verificationCommand: '' });
assert.ok(prompt.includes('Read the full task first with nativ task show task-9 --json'));

console.log('Queue runner tests passed.');
