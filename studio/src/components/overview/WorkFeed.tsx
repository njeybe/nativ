import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { effectiveModel, time } from '../../data/tasks'
import type { Studio } from '../../studio'
import { icons } from '../Status'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { EmptyState } from '../ui/EmptyState'
import { ListRow } from '../ui/ListRow'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../ui/shadcn/Tabs'

export function WorkFeed({ studio }: { studio: Studio }) {
  const [tab, setTab] = useState('activity')
  const { tasks, events, navigate, open } = studio
  const queued = tasks.filter((t) => t.status === 'Queued')
  return (
    <Card className="work-feed">
      <Tabs value={tab} onValueChange={setTab}>
        <header>
          <TabsList variant="line" aria-label="Project updates">
            <TabsTrigger value="activity">Recent activity</TabsTrigger>
            <TabsTrigger value="queue">
              Up next <span>{queued.length}</span>
            </TabsTrigger>
          </TabsList>
          <Button
            variant="link"
            aria-label={tab === 'activity' ? 'View all activity' : 'View all queued tasks'}
            onClick={() => (tab === 'activity' ? navigate('Activity') : navigate('Tasks', 'Queued'))}
          >
            <span>View all</span> <ArrowRight size={16} />
          </Button>
        </header>
        <TabsContent value="activity" className="feed-list">
          {events.slice(0, 4).map(([minute, id, label, status]) => {
            const task = tasks.find((task) => task.id === id)
            if (!task) return null
            const Icon = icons[status]
            return (
              <ListRow
                key={minute + '-' + id}
                className={status}
                chevron={false}
                onClick={() => open(task)}
                leading={<Icon size={17} />}
                trailing={<time>{time(minute)}</time>}
              >
                <b>{label}</b>
                <small>
                  {task.role} · #{id}
                </small>
              </ListRow>
            )
          })}
          {!events.length && <EmptyState title="No activity yet" />}
        </TabsContent>
        <TabsContent value="queue" className="feed-list">
          {queued.map((task) => (
            <ListRow
              key={task.id}
              leading={<small>#{task.id}</small>}
              description={task.role + ' · ' + effectiveModel(task, studio.choices)}
              onClick={() => open(task)}
            >
              <b>{task.title}</b>
            </ListRow>
          ))}
          {!queued.length && <EmptyState title="The queue is clear" />}
        </TabsContent>
      </Tabs>
    </Card>
  )
}
