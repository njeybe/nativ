import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { icons } from '../../components/Status'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { ListRow } from '../../components/ui/ListRow'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../../components/ui/shadcn/Tabs'
import { verdictActor, verdictLabel } from '../LiveActivity'
import { label, time } from '../summary'
import type { View } from '../view'

export function LiveFeed({ view }: { view: View }) {
  const [tab, setTab] = useState('activity')
  const { data, offline, navigate, open } = view
  const queued = data.tasks.filter((t) => t.status === 'Queued' && t.milestone === data.active)
  const verdicts = data.verdicts.map((v) => ({
    at: v.at,
    task: v.task as string | null,
    label: verdictLabel(v),
    state: v.result === 'pass' ? ('Done' as const) : ('Blocked' as const),
    who: verdictActor(v),
  }))
  const entries = data.events.map((e) => ({ ...e, who: label(e.role) }))
  const recent = [...entries, ...verdicts].sort((a, b) => b.at - a.at).slice(0, 4)
  return (
    <Card className="work-feed">
      <Tabs value={tab} onValueChange={setTab}>
        <header>
          <TabsList variant="line" aria-label="Project updates">
            <TabsTrigger value="activity">{offline ? 'Saved activity' : 'Recent activity'}</TabsTrigger>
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
          {recent.map((event, index) => {
            const Icon = icons[event.state]
            const task = data.tasks.find((t) => t.id === event.task)
            const at = <time dateTime={new Date(event.at).toISOString()}>{time(event.at)}</time>
            const text = (
              <>
                <b>{event.label}</b>
                <small>{[event.who, event.task].filter(Boolean).join(' · ')}</small>
              </>
            )
            const key = event.at + '-' + index
            if (!task) {
              return (
                <div key={key} className={'line ' + event.state}>
                  <Icon size={17} />
                  <span className="grow">{text}</span>
                  {at}
                </div>
              )
            }
            return (
              <ListRow
                key={key}
                className={event.state}
                chevron={false}
                leading={<Icon size={17} />}
                trailing={at}
                onClick={() => open({ kind: 'task', id: task.id })}
              >
                {text}
              </ListRow>
            )
          })}
          {!recent.length && <EmptyState title="No recent activity" />}
        </TabsContent>
        <TabsContent value="queue" className="feed-list">
          {queued.map((t) => (
            <ListRow
              key={t.id}
              leading={<small>#{t.id}</small>}
              description={label(t.role) + ' · ' + (t.planned ?? 'Provider default')}
              onClick={() => open({ kind: 'task', id: t.id })}
            >
              <b>{t.title}</b>
            </ListRow>
          ))}
          {!queued.length && <EmptyState title="No queued tasks" />}
        </TabsContent>
      </Tabs>
    </Card>
  )
}
