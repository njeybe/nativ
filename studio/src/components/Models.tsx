import { useState } from 'react'
import { Clock3, Eye, MonitorSmartphone, Search } from 'lucide-react'
import { agents, specialties, assignment, models, isSubagent, roles } from '../data/models'
import type { Studio } from '../studio'
import { AssignmentGroup } from './models/AssignmentGroup'
import { ProviderFilter } from './models/ProviderFilter'
import { WorkerDefault } from './models/WorkerDefault'
import { Button } from './ui/Button'
import { Card } from './ui/Card'
import { EmptyState } from './ui/EmptyState'
import { FilterSelect } from './ui/FilterSelect'
import { Tabs, TabsList, TabsTrigger, TabsContent } from './ui/shadcn/Tabs'

const groups = ['Subagents', 'Agents'] as const
const providers = [...new Set(models.map((model) => model.provider))]

interface Props {
  studio: Studio
  query: string
  clear: () => void
}

export function Models({ studio, query, clear }: Props) {
  const [group, setGroup] = useState<string>('Subagents')
  const [provider, setProvider] = useState('')
  const search = query.trim().toLowerCase()
  const subagents = group === 'Subagents'
  const members = search ? roles : subagents ? specialties : agents
  const matches = members
    .map((role) => {
      const choice = assignment(role, studio.choices)
      const model = models.find((item) => item.name === choice.model)!
      return { role, ...choice, provider: model.provider }
    })
    .filter((row) => Object.values(row).join(' ').toLowerCase().includes(search))
  const counts = providers.map((name) => ({
    name,
    count: matches.filter((row) => row.provider === name).length,
  }))
  const rows = matches.filter((row) => !provider || row.provider === provider)
  const primary = rows.filter(({ role }) => !isSubagent(role))
  const custom = rows.filter(({ role }) => isSubagent(role) && studio.choices[role])
  const inherited = rows.filter(({ role }) => !studio.choices[role])
  const showDefault = subagents && !search

  function reset() {
    setProvider('')
    clear()
  }

  const list = rows.length ? (
    <>
      {!!primary.length && <AssignmentGroup studio={studio} rows={primary} title="Agents" />}
      {!!custom.length && <AssignmentGroup studio={studio} rows={custom} title="Custom" />}
      {(!!inherited.length || (showDefault && !provider)) && (
        <AssignmentGroup studio={studio} rows={inherited} title="From Worker" inherited />
      )}
    </>
  ) : (
    <EmptyState icon={<Search />} title="No matching roles">
      <Button variant="link" onClick={reset}>
        Clear filters
      </Button>
    </EmptyState>
  )
  return (
    <div className="dashboard model-board models">
      <div className="dashboard-meta">
        {studio.locked ? (
          <span>
            <Eye size={16} />
            View only
          </span>
        ) : (
          <span>
            <Clock3 size={16} />
            Future runs only
          </span>
        )}
        <span className="desktop-meta">
          <MonitorSmartphone size={16} />
          In this browser
        </span>
        <FilterSelect
          label="Filter roles by provider"
          value={provider}
          onChange={(e) => setProvider(e.target.value)}
        >
          <option value="">All providers</option>
          {counts.map(({ name }) => (
            <option key={name}>{name}</option>
          ))}
        </FilterSelect>
      </div>
      <Card className="assignments">
        {search ? (
          <>
            <header>
              <h2>
                Matching roles <span className="agent-count">{rows.length}</span>
              </h2>
              <Button variant="link" onClick={reset}>
                Reset
              </Button>
            </header>
            {list}
          </>
        ) : (
          <Tabs
            value={group}
            onValueChange={(value) => {
              setGroup(value)
              setProvider('')
            }}
          >
            <header>
              <TabsList variant="line" aria-label="Role group">
                {groups.map((name) => (
                  <TabsTrigger value={name} key={name}>
                    {name}
                    <span>{name === 'Subagents' ? specialties.length : agents.length}</span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </header>
            {groups.map((name) => (
              <TabsContent value={name} key={name}>
                {group === name && list}
              </TabsContent>
            ))}
          </Tabs>
        )}
      </Card>
      <div className="dashboard-side">
        {showDefault && <WorkerDefault studio={studio} />}
        <ProviderFilter providers={counts} selected={provider} select={setProvider} />
      </div>
    </div>
  )
}
