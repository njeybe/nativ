import { useState } from 'react'
import { EmptyState } from '../components/ui/EmptyState'
import { ListRow } from '../components/ui/ListRow'
import { Sheet } from '../components/ui/Sheet'
import type { WorktreeDiffReply, WorktreesReply } from './contract'
import { codeStyle, useDetail } from './RunLog'
import type { View } from './view'

export function Worktrees({ view }: { view: View }) {
  const [branch, setBranch] = useState('')
  const trees = useDetail<WorktreesReply>('worktrees', 'worktrees')
  const changes = useDetail<WorktreeDiffReply>(
    branch ? 'worktree-diff?' + new URLSearchParams({ branch }) : undefined,
    'branch changes',
  )
  const result = changes.data
  const tasks = new Map(view.data.tasks.map((task) => [task.id, task]))
  const close = () => setBranch('')

  if (trees.status) return trees.status
  if (!trees.data?.worktrees.length) return <EmptyState title="No worktrees available" />
  return (
    <>
      {trees.data.worktrees.map((tree) => {
        const task = tree.taskId && tasks.get(tree.taskId)
        const running = task && (task.status === 'Running' || tree.taskStatus === 'in_progress')
        const count = tree.filesChanged
        const files = tree.gitError
          ? 'File count unavailable'
          : count + (count === 1 ? ' file' : ' files')
        return (
          <ListRow
            key={tree.path}
            description={[tree.taskId, tree.state, files].filter(Boolean).join(' · ')}
            trailing={<small>{running ? 'Transcript' : 'Changes'}</small>}
            onClick={() => {
              if (!task) return setBranch(tree.branch)
              view.open({ kind: 'task', id: task.id, tab: running ? 'transcript' : 'changes' })
            }}
          >
            <b style={{ overflowWrap: 'anywhere' }}>{tree.branch}</b>
          </ListRow>
        )
      })}
      {branch && (
        <Sheet labelledBy="branch-title" backLabel="Worktrees" onBack={close} onClose={close}>
          <h2 id="branch-title" style={{ overflowWrap: 'anywhere' }}>
            Changes · {branch}
          </h2>
          {changes.status}
          {result && (
            <>
              {result.filesChanged.map((file) => (
                <p key={file} style={{ overflowWrap: 'anywhere' }}>
                  <code>{file}</code>
                </p>
              ))}
              {result.bookkeepingHidden > 0 && (
                <small>{result.bookkeepingHidden} bookkeeping files hidden</small>
              )}
              {result.diff ? (
                <pre style={codeStyle}>{result.diff}</pre>
              ) : (
                <EmptyState title={result.hasChanges ? 'No diff available' : 'No changes yet'} />
              )}
            </>
          )}
        </Sheet>
      )}
    </>
  )
}
