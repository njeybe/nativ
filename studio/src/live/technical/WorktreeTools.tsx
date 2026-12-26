import { useCallback, useEffect, useState } from 'react'
import { FileCode2, GitBranch, GitMerge, Terminal } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { EmptyState } from '../../components/ui/EmptyState'
import { Input } from '../../components/ui/Input'
import { Notice } from '../../components/ui/Notice'
import { Sheet } from '../../components/ui/Sheet'
import { Skeleton } from '../../components/ui/Skeleton'
import { api } from '../client'
import type { Snapshot, WorktreesReply, WorktreeView, WorktreeDiffReply } from '../contract'
import { codeStyle, useDetail } from '../RunLog'
import { stamp } from '../summary'
import { useJob } from '../useJob'
import { offlineText } from './job-texts'
import { RunDetail, runRows, type RunRow } from './Runs'

interface Props {
  data: Snapshot
  owner: boolean
  offline: boolean
}

type Tasks = Map<string, Snapshot['tasks'][number]>
type Outcome = { message: string; error?: boolean }

// The task title with its number, as the design shows it: "Show pickup hours #126".
export function taskName(title: string, taskId?: string | null) {
  const number = taskId?.match(/(\d+)$/)?.[1]
  return number ? `${title} #${number}` : title
}

// Reads the worktrees once and again after every change; a failed read can be retried.
function useTrees(enabled: boolean) {
  const [trees, setTrees] = useState<WorktreesReply>()
  const [failed, setFailed] = useState(false)
  const load = useCallback(async () => {
    setFailed(false)
    try {
      setTrees((await api('worktrees')) as WorktreesReply)
    } catch {
      setFailed(true)
    }
  }, [])
  useEffect(() => {
    if (enabled) void load()
  }, [enabled, load])
  return { trees, failed, load }
}

// The merge is a job: its state is read until Core reports the result.
function mergeNotice(state: ReturnType<typeof useJob>['status'], title: string) {
  if (state.state === 'starting' || state.state === 'running') {
    return <Notice>Merging into main…</Notice>
  }
  if (state.state === 'done') return <Notice>Merged “{title}” into main.</Notice>
  if (state.state === 'failed') return <Notice error>{state.message}</Notice>
  if (state.state === 'unknown' || state.state === 'lost') {
    return (
      <p className="tech-tone" data-tone="wait" role="status">
        Check the latest activity before trying again.
      </p>
    )
  }
  return null
}

function PendingChanges({ branch }: { branch: string }) {
  const changes = useDetail<WorktreeDiffReply>(
    'worktree-diff?' + new URLSearchParams({ branch }),
    'changes',
  )
  const result = changes.data
  return (
    <>
      {changes.status}
      {result && !result.hasChanges && <EmptyState title="No changes yet" />}
      {result?.hasChanges && (
        <>
          <p>{fileCountLabel(result.filesChanged.length)} changed on this branch.</p>
          <details>
            <summary>View pending changes</summary>
            {result.diff ? (
              <pre style={codeStyle}>{result.diff}</pre>
            ) : (
              <EmptyState title="No diff available" />
            )}
          </details>
        </>
      )}
    </>
  )
}

function statusOf(tree: WorktreeView, running: boolean) {
  if (running) return { tone: 'ink', text: 'Running' }
  if (tree.mergeEligible) return { tone: 'ok', text: 'Ready to merge' }
  return { tone: '', text: 'Not ready to merge' }
}

interface RowProps {
  tree: WorktreeView
  task?: Snapshot['tasks'][number]
  run?: RunRow
  data: Snapshot
  offline: boolean
  busy: boolean
  reload: () => Promise<void>
  onRemove: (tree: WorktreeView, title: string) => void
}

function WorktreeRow({ tree, task, run, data, offline, busy, reload, onRemove }: RowProps) {
  const job = useJob('merge', tree.taskId ?? '')
  const [asking, setAsking] = useState<'merge' | 'remove'>()
  const [typed, setTyped] = useState('')
  const title = task ? taskName(task.title, tree.taskId) : tree.branch
  const running = task?.status === 'Running' || tree.taskStatus === 'in_progress'
  const merging = job.status.state === 'starting' || job.status.state === 'running'
  const noTask = !tree.taskId
  const mergeOff = noTask || running || merging || busy || !tree.mergeEligible
  const removeOff = noTask || running || merging || busy
  const finished = job.status.state === 'done'
  const status = statusOf(tree, running)

  // A merge that is done, lost or unknown reads the worktrees again; the rows stay until then.
  useEffect(() => {
    const unconfirmed = job.status.state === 'lost' || job.status.state === 'unknown'
    if (finished || unconfirmed) void reload()
  }, [job.status.state, finished, reload])

  // The dialog focuses its first field, so the confirmation moves focus to Cancel once it is open.
  useEffect(() => {
    if (asking) document.getElementById(`cancel-${tree.taskId}`)?.focus()
  }, [asking, tree.taskId])

  function confirmMerge() {
    setAsking(undefined)
    void job.start('worktrees/action', { action: 'merge', taskId: tree.taskId })
  }

  function confirmRemove() {
    setAsking(undefined)
    setTyped('')
    onRemove(tree, title)
  }

  let reason = 'The reason was not given.'
  if (running) reason = 'Wait for the task to finish before merging.'
  else if (tree.mergeEligible) reason = 'You can merge these changes into main.'
  else if (tree.mergeBlockedReason) reason = tree.mergeBlockedReason

  return (
    <article className="technical-row">
      <div className="technical-row-head">
        <b>{title}</b>
        <span className="tech-tone" data-tone={status.tone}>
          {status.text}
        </span>
      </div>
      <p>{reason}</p>
      {mergeNotice(job.status, title)}
      <div className="technical-row-actions">
        {running ? (
          <TranscriptButton
            title={title}
            taskId={tree.taskId ?? null}
            run={run}
            data={data}
            offline={offline}
          />
        ) : (
          <ChangesButton tree={tree} title={title} />
        )}
        <Button className="technical-remove" disabled={removeOff} onClick={() => setAsking('remove')}>
          Remove
        </Button>
        <Button variant="secondary" disabled={mergeOff} onClick={() => setAsking('merge')}>
          <GitMerge size={17} />
          Merge
        </Button>
      </div>
      {asking === 'merge' && (
        <Dialog labelledBy={`merge-${tree.taskId}`} onClose={() => setAsking(undefined)}>
          <div className="technical-dialog">
            <h2 id={`merge-${tree.taskId}`}>Merge into main?</h2>
            <p>
              {title} · {tree.branch}
            </p>
            <p>
              This adds all changes from this task to main, including unfinished edits. After the merge,
              Studio removes the separate branch and worktree.
            </p>
            <div className="technical-actions">
              <Button id={`cancel-${tree.taskId}`} onClick={() => setAsking(undefined)}>
                Cancel
              </Button>
              <Button variant="primary" onClick={confirmMerge}>
                Merge
              </Button>
            </div>
          </div>
        </Dialog>
      )}
      {asking === 'remove' && (
        <Dialog labelledBy={`remove-${tree.taskId}`} onClose={() => setAsking(undefined)}>
          <div className="technical-dialog">
            <h2 id={`remove-${tree.taskId}`}>Remove this worktree?</h2>
            <p>
              This permanently deletes the worktree, its branch and all changes on it, including
              unfinished edits. You can’t undo this.
            </p>
            <Input
              label={`Type ${tree.branch} to confirm`}
              autoComplete="off"
              spellCheck={false}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
            <div className="technical-actions">
              <Button id={`cancel-${tree.taskId}`} onClick={() => setAsking(undefined)}>
                Cancel
              </Button>
              <Button variant="primary" disabled={typed !== tree.branch} onClick={confirmRemove}>
                Remove worktree
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </article>
  )
}

function ChangesButton({ tree, title }: { tree: WorktreeView; title: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <FileCode2 size={17} />
        Changes
      </Button>
      {open && (
        <Sheet
          labelledBy={`changes-${tree.taskId}`}
          backLabel="Worktrees"
          onBack={() => setOpen(false)}
          onClose={() => setOpen(false)}
        >
          <h2 id={`changes-${tree.taskId}`}>{title}</h2>
          <small>{tree.branch}</small>
          <PendingChanges branch={tree.branch} />
        </Sheet>
      )}
    </>
  )
}

// A running task shows its transcript; the raw log stays behind its own switch.
function TranscriptButton({
  title,
  taskId,
  run,
  data,
  offline,
}: {
  title: string
  taskId: string | null
  run?: RunRow
  data: Snapshot
  offline: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Terminal size={17} />
        Transcript
      </Button>
      {open && (
        <Sheet
          labelledBy={`transcript-${taskId}`}
          backLabel="Worktrees"
          onBack={() => setOpen(false)}
          onClose={() => setOpen(false)}
        >
          <h2 id={`transcript-${taskId}`}>{title}</h2>
          {run ? (
            <RunDetail row={run} data={data} offline={offline} />
          ) : (
            <EmptyState title="No run recorded" />
          )}
        </Sheet>
      )}
    </>
  )
}

function fileCountLabel(count: number) {
  return `${count} ${count === 1 ? 'file' : 'files'}`
}

function countLabel(count: number) {
  return `${count} ${count === 1 ? 'worktree' : 'worktrees'}`
}

export function WorktreeTools({ data, owner, offline }: Props) {
  const live = owner && !offline
  const { trees, failed, load } = useTrees(live)
  const [removing, setRemoving] = useState(false)
  const [outcome, setOutcome] = useState<Outcome>()
  const tasks: Tasks = new Map(data.tasks.map((task) => [task.id, task]))
  const runs = runRows(data)

  // A removal is sent once; the list is read again afterwards so it shows what is left.
  async function remove(tree: WorktreeView, title: string) {
    setRemoving(true)
    setOutcome(undefined)
    try {
      await api('worktrees/action', 'POST', { action: 'remove', taskId: tree.taskId })
      setOutcome({ message: `Removed the worktree and changes for “${title}”.` })
    } catch {
      setOutcome({
        error: true,
        message: 'Couldn’t remove the worktree. Refresh to see what’s still there.',
      })
    } finally {
      setRemoving(false)
      await load()
    }
  }

  if (!owner) {
    return <Notice>Read-only. To change worktrees, run nativ studio in a terminal.</Notice>
  }
  if (offline) {
    return (
      <Notice error>
        {offlineText} Showing the last update from {stamp(data.at)}. Changes are paused.
      </Notice>
    )
  }
  return (
    <>
      <div className="technical-intro">
        <span>
          <GitBranch size={17} aria-hidden="true" />
          Worktrees keep each task’s changes separate.
        </span>
        <span>Merges go to main</span>
      </div>
      {outcome && (
        <Notice error={outcome.error}>
          {outcome.message}
          {outcome.error && (
            <Button variant="link" onClick={() => void load()}>
              Refresh
            </Button>
          )}
        </Notice>
      )}
      {!trees && !failed && <Skeleton label="Loading worktrees" rows={3} />}
      {failed && (
        <Notice error>
          Couldn’t load worktrees.{' '}
          <Button variant="link" onClick={() => void load()}>
            Try again
          </Button>
        </Notice>
      )}
      {trees && !trees.worktrees.length && <EmptyState title="No worktrees available" />}
      {trees && trees.worktrees.length > 0 && (
        <Card className="technical-panel">
          <div className="technical-panel-head">
            <h2>Worktrees</h2>
            <small>{countLabel(trees.worktrees.length)}</small>
          </div>
          {trees.worktrees.map((tree) => (
            <WorktreeRow
              key={tree.path}
              tree={tree}
              task={tree.taskId ? tasks.get(tree.taskId) : undefined}
              run={runs.find((run) => run.taskId === tree.taskId)}
              data={data}
              offline={offline}
              busy={removing}
              reload={load}
              onRemove={remove}
            />
          ))}
        </Card>
      )}
    </>
  )
}
