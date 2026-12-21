import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { ActivityLog } from '../src/components/ActivityLog'
import { Inspector } from '../src/components/Inspector'
import { TaskDetail } from '../src/components/TaskDetail'
import { ModelForm } from '../src/components/ModelForm'
import { Navigation } from '../src/components/Navigation'
import { GlassContainer } from '../src/components/ui/GlassContainer'
import { initial, type Role } from '../src/data/models'
import { activity, sampleTasks, type Task } from '../src/data/tasks'
import type { Page, Studio } from '../src/studio'

const meta = { title: 'Studio/Shared patterns' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

function History({ empty = false, recent = false }) {
  const [compact, setCompact] = useState(recent)
  const [task, setTask] = useState<Task>()
  const [role, setRole] = useState<Role>()
  const close = () => {
    setTask(undefined)
    setRole(undefined)
  }
  const studio: Studio = {
    tasks: sampleTasks,
    events: empty ? [] : activity,
    choices: initial,
    offline: false,
    complete: false,
    locked: true,
    open: setTask,
    edit: setRole,
    navigate: () => setCompact(false),
  }
  return (
    <>
      <ActivityLog studio={studio} compact={compact} />
      {task && (
        <Inspector
          label={role ? 'Run details' : 'Activity'}
          editing={!!role}
          back={() => (role ? setRole(undefined) : close())}
          close={close}
        >
          {role ? (
            <ModelForm role={role} studio={studio} save={() => {}} />
          ) : (
            <TaskDetail studio={studio} task={task} />
          )}
        </Inspector>
      )}
    </>
  )
}

export const ActivityAndInspector: Story = {
  parameters: { guide: 'Open an event to inspect the run and its model with viewer access.' },
  render: () => <History />,
}
export const RecentActivity: Story = { render: () => <History recent /> }
export const EmptyActivity: Story = { render: () => <History empty /> }

export const ResponsiveNavigation: Story = {
  parameters: {
    guide:
      'Resize the frame to switch between sidebar, tablet rail and phone tabs. On a phone, drag across the dock to change pages.',
  },
  render: function ResponsiveNavigation() {
    const [page, setPage] = useState<Page>('Overview')
    return (
      <div className="example-navigation">
        <GlassContainer as="aside">
          <Navigation page={page} navigate={setPage} />
        </GlassContainer>
        <h2>{page}</h2>
      </div>
    )
  },
}
