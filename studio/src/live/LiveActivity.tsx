import { useEffect, useState } from 'react'
import { DashboardSearch } from '../components/ui/DashboardSearch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/shadcn/Tabs'
import { PastDecisions } from './activity/PastDecisions'
import { Reports } from './activity/Reports'
import { Updates } from './activity/Updates'
import './activity/activity.css'
import type { Snapshot, Verdict } from './contract'
import { label } from './summary'
import type { View } from './view'

export function verdictLabel(v: Verdict) {
  return 'Criterion ' + v.criterion + (v.result === 'pass' ? ' passed' : ' failed')
}

export function verdictActor(v: Verdict) {
  return v.actor ? 'Decided by ' + label(v.actor) : 'Actor unknown'
}

const sections = ['updates', 'decisions', 'reports'] as const
type Section = (typeof sections)[number]
const hashKey = 'activity'

// The section is kept in the page hash, so a link such as #page=Activity&activity=reports opens it.
function sectionFromHash(): Section {
  const value = new URLSearchParams(location.hash.slice(1)).get(hashKey)
  return sections.find((section) => section === value) ?? 'updates'
}

interface Props {
  view: View
  query: string
  setQuery: (query: string) => void
  baseline?: Snapshot
}

export function LiveActivity({ view, query, setQuery }: Props) {
  const [section, setSection] = useState<Section>(sectionFromHash)

  useEffect(() => {
    const sync = () => setSection(sectionFromHash())
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])

  function choose(next: Section) {
    setSection(next)
    const params = new URLSearchParams(location.hash.slice(1))
    params.set(hashKey, next)
    history.replaceState(history.state, '', '#' + params)
  }

  return (
    <div className="activity-page">
      <Tabs value={section} onValueChange={(value) => choose(value as Section)}>
        <div className="activity-bar">
          <TabsList variant="line" aria-label="Activity sections">
            <TabsTrigger value="updates">Updates</TabsTrigger>
            <TabsTrigger value="decisions">Decisions</TabsTrigger>
            <TabsTrigger value="reports">Reports</TabsTrigger>
          </TabsList>
          <DashboardSearch
            label="Search activity"
            placeholder="Search events, tasks, agents"
            query={query}
            setQuery={setQuery}
          />
        </div>
        <TabsContent value="updates">
          <Updates view={view} query={query} setQuery={setQuery} />
        </TabsContent>
        <TabsContent value="decisions">
          <PastDecisions view={view} query={query} setQuery={setQuery} />
        </TabsContent>
        <TabsContent value="reports">
          <Reports view={view} />
        </TabsContent>
      </Tabs>
    </div>
  )
}
