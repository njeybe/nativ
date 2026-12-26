import { useState } from 'react'
import { ArrowRight, Layers } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { Notice } from '../../components/ui/Notice'
import { Select } from '../../components/ui/Select'
import { Sheet } from '../../components/ui/Sheet'
import type { ChangesReply, Snapshot } from '../contract'
import { codeStyle, useDetail } from '../RunLog'
import { stamp } from '../summary'
import { offlineText } from './job-texts'
import { taskName } from './WorktreeTools'

export interface RiskFile {
  path: string
  score: number
  level: string
  tasks: string[]
  added?: number
  removed?: number
  reasons: string[]
}

export interface RiskReply {
  tasks: { id: string; title: string; status: string }[]
  files: RiskFile[]
}

interface Props {
  data: Snapshot
  owner: boolean
  offline: boolean
}

interface Viewing {
  file: RiskFile
  taskId: string
}

// Keeps the diff of one file out of the whole task diff; a section starts at each "diff --git".
export function fileDiff(diff: string, path: string) {
  return diff
    .split(/^(?=diff --git )/m)
    .find((section) => section.split('\n', 1)[0].endsWith(' b/' + path))
}

// Gold marks the two higher levels; a low level is plain white text.
function riskTone(level: string) {
  return level === 'low' ? 'ink' : 'wait'
}

function riskWords(level: string) {
  return `${level.charAt(0).toUpperCase()}${level.slice(1)} risk`
}

function FileChanges({ path, taskId }: { path: string; taskId: string }) {
  const changes = useDetail<ChangesReply>(
    'changes?' + new URLSearchParams({ task: taskId, full: 'true' }),
    'changes',
  )
  const result = changes.data
  if (!result) return changes.status ?? null
  if (!result.files.length) return <EmptyState title="No changes to review yet" />
  const section = result.diff ? fileDiff(result.diff, path) : undefined
  if (!section) return <Notice>Studio couldn’t show the changes for this file.</Notice>
  return <pre style={codeStyle}>{section}</pre>
}

export function Risk({ data, owner, offline }: Props) {
  const live = owner && !offline
  const risk = useDetail<RiskReply>(live ? 'risk' : undefined, 'changed files')
  const [viewing, setViewing] = useState<Viewing>()

  if (!owner) {
    return <Notice>Read-only. To see changed files, run nativ studio in a terminal.</Notice>
  }
  if (offline) {
    return (
      <Notice error>
        {offlineText} Showing the last update from {stamp(data.at)}. Changes are paused.
      </Notice>
    )
  }
  if (!risk.data) return risk.status ?? null
  const files = [...risk.data.files].sort((a, b) => b.score - a.score)
  const titles = new Map(risk.data.tasks.map((task) => [task.id, task.title]))
  if (!files.length) return <EmptyState title="No changes to review yet" />
  const milestone = data.milestones.find((item) => item.id === data.active)
  const intro = milestone?.outcomeName ?? milestone?.name ?? 'Changed files'
  const count = `${files.length} changed ${files.length === 1 ? 'file' : 'files'}`

  return (
    <>
      <div className="technical-intro">
        <span>
          <Layers size={17} aria-hidden="true" />
          {intro}
        </span>
        <span>{count}</span>
      </div>
      <Card className="technical-panel">
        <div className="technical-panel-head">
          <h2>Changed files</h2>
          <small>Highest risk first</small>
        </div>
        {files.map((file) => {
          const taskId = file.tasks[0]
          const names = file.tasks.map((id) =>
            taskName(titles.get(id) ?? 'Task outside this project', id),
          )
          return (
            <article className="technical-row" key={file.path}>
              <div className="technical-row-head">
                <b>{names.join(', ')}</b>
                <span className="tech-tone" data-tone={riskTone(file.level)}>
                  {riskWords(file.level)}
                </span>
              </div>
              {file.reasons.length ? (
                file.reasons.map((reason) => <p key={reason}>{reason}</p>)
              ) : (
                <p>No reason recorded for this file yet.</p>
              )}
              <div className="technical-row-actions">
                <small>{file.path}</small>
                <Button disabled={!taskId} onClick={() => setViewing({ file, taskId })}>
                  <ArrowRight size={17} />
                  View changes
                </Button>
              </div>
            </article>
          )
        })}
      </Card>
      {viewing && (
        <RiskChanges viewing={viewing} titles={titles} onClose={() => setViewing(undefined)} />
      )}
    </>
  )
}

function RiskChanges({
  viewing,
  titles,
  onClose,
}: {
  viewing: Viewing
  titles: Map<string, string>
  onClose: () => void
}) {
  const [taskId, setTaskId] = useState(viewing.taskId)
  const { file } = viewing
  return (
    <Sheet labelledBy="risk-changes-title" backLabel="Changed files" onBack={onClose} onClose={onClose}>
      <h2 id="risk-changes-title" tabIndex={-1}>
        {taskName(titles.get(taskId) ?? 'Task outside this project', taskId)}
      </h2>
      <small>{file.path}</small>
      {file.tasks.length > 1 && (
        <Select label="Task" value={taskId} onChange={(event) => setTaskId(event.target.value)}>
          {file.tasks.map((id) => (
            <option key={id} value={id}>
              {taskName(titles.get(id) ?? 'Task outside this project', id)}
            </option>
          ))}
        </Select>
      )}
      <FileChanges path={file.path} taskId={taskId} />
    </Sheet>
  )
}
