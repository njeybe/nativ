import { useState } from 'react'
import { EmptyState } from '../components/ui/EmptyState'
import { Select } from '../components/ui/Select'
import type { ChangesReply, WorktreeDiffReply, WorktreesReply } from './contract'
import { codeStyle, useDetail } from './RunLog'

export function Changes({ task }: { task?: string | null }) {
  const [branch, setBranch] = useState('')
  const trees = useDetail<WorktreesReply>('worktrees', 'worktrees')
  const options = trees.data?.worktrees.filter((tree) => !tree.taskId || !task || tree.taskId === task)
  const tree = options?.find((item) => item.branch === branch)
  const taskPath = task && !branch ? 'changes?' + new URLSearchParams({ task, full: 'true' }) : undefined
  const byTask = tree?.taskId
  const treePath = tree
    ? 'worktree-diff?' + new URLSearchParams(byTask ? { task: byTask } : { branch })
    : undefined
  const changes = useDetail<ChangesReply | WorktreeDiffReply>(treePath ?? taskPath, 'changes')
  const result = changes.data
  const files =
    result &&
    ('files' in result
      ? result.files.map((file) => `${file.path} (+${file.added} -${file.removed})`)
      : result.filesChanged)
  return (
    <section aria-label="File changes">
      {trees.status}
      {options && options.length > 0 && (
        <Select label="Compare changes" value={branch} onChange={(e) => setBranch(e.target.value)}>
          <option value="">{task ? `Task · ${task}` : 'Choose a copy of the code'}</option>
          {options.map((item) => (
            <option key={item.path} value={item.branch}>
              Copy · {item.branch}
            </option>
          ))}
        </Select>
      )}
      {!task && !options?.length && !trees.status && <EmptyState title="No copies available" />}
      {changes.status}
      {result && (
        <>
          {files && files.length > 0 && (
            <details style={{ marginBlock: 'var(--space-4)' }}>
              <summary>
                {files.length} {files.length === 1 ? 'file' : 'files'} changed
              </summary>
              {files.map((file) => (
                <p key={file}>
                  <code>{file}</code>
                </p>
              ))}
            </details>
          )}
          {result.bookkeepingHidden > 0 && (
            <small>{result.bookkeepingHidden} bookkeeping files hidden</small>
          )}
          {result.diff ? (
            <pre style={codeStyle}>{result.diff}</pre>
          ) : (
            <EmptyState title={files?.length ? 'No diff available' : 'No changes yet'} />
          )}
          {'diffTruncated' in result && result.diffTruncated && (
            <small>Diff truncated. Review the full changes on this computer.</small>
          )}
        </>
      )}
    </section>
  )
}
