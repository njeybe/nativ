import { useEffect, useState } from 'react'
import { StudioShell } from './components/StudioShell'
import type { Page, Studio } from './studio'
import {
  type Role,
  type Assignments,
  type Choice,
  assignment,
  initial,
  parseChoices,
} from './data/models'
import { activity, sampleTasks, completed, finish, release, type Filter, type Task } from './data/tasks'
import { ActivityLog } from './components/ActivityLog'
import { Agents } from './components/Agents'
import { Inspector } from './components/Inspector'
import { ModelForm } from './components/ModelForm'
import { Models } from './components/Models'
import { Overview } from './components/Overview'
import type { Mode } from './components/settings/DemoStateSelect'
import { TaskDetail } from './components/TaskDetail'
import { Tasks } from './components/Tasks'
import { DashboardSearch } from './components/ui/DashboardSearch'
import { Notice } from './components/ui/Notice'

const storageKey = 'nativ-studio.demo.models.v1'

const searchFields: Partial<Record<Page, { label: string; placeholder: string }>> = {
  Tasks: { label: 'Find a task or agent', placeholder: 'Search tasks, agents, models' },
  Activity: { label: 'Search activity', placeholder: 'Search events, tasks, agents' },
  Models: { label: 'Search model assignments', placeholder: 'Search roles, models, providers' },
}

function load() {
  try {
    const stored = localStorage.getItem(storageKey)
    return { choices: stored ? parseChoices(stored) : initial, warning: '' }
  } catch {
    return { choices: initial, warning: 'Could not load model choices. Showing sample defaults.' }
  }
}
export function App({ initialPage = 'Overview' }: { initialPage?: Page | 'Settings' }) {
  const [start] = useState(load)
  const [choices, setChoices] = useState<Assignments>(start.choices)
  const [page, setPage] = useState<Page>(initialPage === 'Settings' ? 'Overview' : initialPage)
  const [mode, setMode] = useState<Mode>('In progress')
  const [finishedTasks, setFinishedTasks] = useState<Task[]>([])
  const [connected, setConnected] = useState(navigator.onLine)
  const [task, setTask] = useState<Task>()
  const [role, setRole] = useState<Role>()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('All')
  const [notice, setNotice] = useState(start.warning)
  const [error, setError] = useState('')
  const offline = mode === 'Offline' || !connected
  const complete = mode === 'All done'
  const locked = offline || mode === 'Read-only'
  function changeMode(value: Mode) {
    if (value === 'All done') setFinishedTasks(finish(sampleTasks, choices))
    setMode(value)
  }
  function navigate(next: Page, status: Filter = 'All') {
    setFilter(status)
    setQuery('')
    setPage(next)
    setNotice('')
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    function update() {
      setConnected(navigator.onLine)
    }
    addEventListener('offline', update)
    addEventListener('online', update)

    return () => {
      removeEventListener('offline', update)
      removeEventListener('online', update)
    }
  }, [])
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(''), 4800)
    return () => clearTimeout(id)
  }, [notice])
  function save(choice: Choice | null) {
    if (!role || locked) return
    const next = { ...choices, [role]: choice }
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
    } catch {
      setError('Your browser could not save this choice. Allow local storage and try again.')
      return
    }
    setChoices(next)
    setNotice(role + ' will use ' + assignment(role, next).model + ' on the next run.')
    if (page === 'Models') {
      // A role can move groups or disappear from a filtered list after saving.
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return
        const row = document.getElementById('assignment-' + encodeURIComponent(role))
        const target = row ?? document.getElementById('find')
        target?.focus()
      })
    }
    setError('')
    setRole(undefined)
  }
  function close() {
    setTask(undefined)
    setRole(undefined)
    setError('')
  }
  function back() {
    if (role) {
      setRole(undefined)
      setError('')
    } else close()
  }
  const studio: Studio = {
    choices,
    offline,
    complete,
    locked,
    navigate,
    open: setTask,
    edit: setRole,
    tasks: complete ? finishedTasks : sampleTasks,
    events: complete ? completed : activity,
  }
  const state = offline ? 'Offline' : mode === 'Read-only' ? 'Read-only' : 'Demo'
  const searchField = searchFields[page]
  const message = notice && <Notice onDismiss={() => setNotice('')}>{notice}</Notice>
  return (
    <StudioShell
      offline={offline}
      page={page}
      state={state}
      navigate={navigate}
      demo={{
        mode,
        change: changeMode,
        release,
        initialSettings: initialPage === 'Settings',
      }}
      searchField={searchField && <DashboardSearch {...searchField} query={query} setQuery={setQuery} />}
    >
      {offline && <Notice>Offline. Model changes are paused.</Notice>}
      {!task && !role && message}
      <div key={page} className="page">
        {page === 'Overview' && <Overview studio={studio} />}
        {page === 'Agents' && <Agents studio={studio} />}
        {page === 'Tasks' && (
          <Tasks
            studio={studio}
            query={query}
            setQuery={setQuery}
            filter={filter}
            setFilter={setFilter}
          />
        )}
        {page === 'Activity' && <ActivityLog studio={studio} query={query} clear={() => setQuery('')} />}
        {page === 'Models' && <Models studio={studio} query={query} clear={() => setQuery('')} />}
      </div>
      {(task || role) && (
        <Inspector
          editing={!!role}
          back={back}
          close={close}
          label={role && task ? 'Run details' : page}
        >
          {error && <Notice error>{error}</Notice>}
          {!role && message}
          {role ? (
            <ModelForm role={role} studio={studio} save={save} />
          ) : (
            task && <TaskDetail task={task} studio={studio} />
          )}
        </Inspector>
      )}
    </StudioShell>
  )
}
