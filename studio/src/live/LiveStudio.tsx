import { useState, useEffect, useRef } from 'react'
import { StudioShell } from '../components/StudioShell'
import { Inspector } from '../components/Inspector'
import { Notice } from '../components/ui/Notice'
import { DashboardSearch } from '../components/ui/DashboardSearch'
import { Connect } from './Connect'
import { Palette } from './Palette'
import { findItems, type FindActions } from './palette-search'
import { openWeekReport } from './overview/BusinessPanel'
import { ConnectionNotice, isVersionCause } from './ConnectionNotice'
import { ProjectStamp } from './ProjectStamp'
import { Overview } from './Overview'
import { LiveDirectory } from './agents/LiveDirectory'
import { LiveActivity } from './LiveActivity'
import { LiveTasks } from './LiveTasks'
import { LiveModels } from './LiveModels'
import { ModelEditor } from './ModelEditor'
import { PlanControls, PlanStatus } from './PlanControls'
import { Details } from './Details'
import { InboxPanel } from './Inbox'
import { LiveSettings } from './LiveSettings'
import { useMonitor, type Cause } from './useMonitor'
import { api, ApiError } from './client'
import { stamp, label } from './summary'
import type { Change, Session } from './contract'
import {
  goTo,
  readRoute,
  routeHash,
  type Destination,
  type Filter,
  type Requests,
  type Route,
  type View,
} from './view'
import type { Page } from '../pages'
import './live.css'
import './agents/agents.css'

const titles = { task: 'Task', lane: 'Agent', model: 'Models' }

function failure(cause?: Cause) {
  return cause === 'core' || cause === 'unknown' ? cause : 'host'
}

export default function LiveStudio() {
  const monitor = useMonitor()
  const { session, status, cause } = monitor
  if (!session || status === 'signedOut' || isVersionCause(cause)) return <Connect monitor={monitor} />
  return <Dashboard key={session.device} session={session} monitor={monitor} />
}

function Dashboard({ session, monitor }: { session: Session; monitor: ReturnType<typeof useMonitor> }) {
  const { status, cause, baseline, refresh, cacheFailed } = monitor
  const [route, setRoute] = useState(readRoute)
  const { page, tasksTab, filter, milestone, requests, stack } = route
  const [notice, setNotice] = useState('')
  // The decision closed last is focused again when its row returns to the list.
  const [returnTo, setReturnTo] = useState<string>()
  // The data-opener of the control that opened Needs you, focused again when it closes.
  const opener = useRef<string | undefined>(undefined)
  const decision = requests?.decision
  const previousDecision = useRef(decision)
  // Lives here so the search survives a visit to Settings.
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [finding, setFinding] = useState(false)
  const data = session.snapshot
  const offline = status !== 'live'
  const panel = stack.at(-1)
  const parent = stack.at(-2)
  const role = panel?.kind === 'model' ? data.roles.find((r) => r.role === panel.role) : undefined
  const locked = offline
    ? 'Reconnect to change models.'
    : !session.owner
      ? 'Read-only. To change models, run nativ studio in a terminal.'
      : !session.canEdit
        ? session.providers === undefined && data.roles.length > 0
          ? 'Checking which models are available.'
          : 'No available models. Check providers on this computer.'
        : undefined

  function visit(next: Route, replace = false) {
    const hash = routeHash(next)
    if (hash === location.hash) return
    const state = { requests: !!next.requests }
    if (replace) history.replaceState({ ...history.state, ...state }, '', hash)
    else {
      const depth = Math.min(next.stack.length, (history.state?.depth ?? 0) + 1)
      history.pushState({ depth, ...state }, '', hash)
    }
    setRoute(next)
  }

  // One step back inside Needs you: a decision to the list, the list to Overview.
  function leaveRequests() {
    if (history.state?.requests) return history.back()
    const parent: Requests | undefined = requests?.decision || requests?.lowRisk ? {} : undefined
    visit({ ...route, requests: parent, stack: [] }, true)
  }

  function openRequests(next: Requests) {
    // Only the control that opens Needs you is remembered, not the decision rows inside it.
    const control = document.activeElement?.closest<HTMLElement>('[data-opener]')
    if (!requests) opener.current = control?.dataset.opener
    visit({ ...route, requests: next, stack: [] })
  }

  function overviewFromRequests() {
    navigate('Overview')
  }

  function open(destination: Destination) {
    if (destination.kind === 'requests') return openRequests({})
    visit({ ...route, stack: [...stack, destination] })
  }

  function navigate(next: Page, filter: Filter = 'All', scope?: string) {
    const milestone = next === 'Tasks' ? (scope ?? data.active ?? '') : undefined
    visit({ page: next, tasksTab: 'board', filter, milestone, stack: [] })
    setNotice('')
    setQuery('')
    window.scrollTo(0, 0)
  }

  function toggleSettings() {
    if (page !== 'Settings') {
      const next: Route = { page: 'Settings', tasksTab, filter, milestone, stack: [] }
      history.pushState({ depth: 0, settings: true }, '', routeHash(next))
      setRoute(next)
      window.scrollTo(0, 0)
      return
    }
    // A pasted Settings link has no page behind it, so fall back to Overview.
    if (history.state?.settings) history.back()
    else navigate('Overview')
  }

  function dismiss(count: number) {
    // A pasted link may have no matching browser history behind it.
    if (history.state?.depth >= count) history.go(-count)
    else visit({ ...route, stack: stack.slice(0, -count) }, true)
  }

  const onRequests = !!requests
  useEffect(() => {
    const before = previousDecision.current
    previousDecision.current = decision
    // Only leaving a decision names the row to focus; opening or leaving the page clears it.
    setReturnTo(before && !decision ? before : undefined)
  }, [decision, onRequests])

  // Leaving Needs you by Escape or a back link puts the focus on the control that opened it.
  const wasOnRequests = useRef(false)
  useEffect(() => {
    const leaving = wasOnRequests.current && !onRequests
    wasOnRequests.current = onRequests
    if (leaving && opener.current) {
      document.querySelector<HTMLElement>(`[data-opener="${opener.current}"]`)?.focus()
    }
  }, [onRequests])

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || !requests || stack.length) return
      if (document.querySelector('dialog[open]')) return
      leaveRequests()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [route])

  useEffect(() => {
    // Give a fresh inspector link a page to return to, without adding entries on reload.
    const initial = readRoute()
    if (initial.stack.length === 1 && !history.state?.depth) {
      history.replaceState({ depth: 0 }, '', routeHash({ ...initial, stack: [] }))
      history.pushState({ depth: 1 }, '', routeHash(initial))
    }
    function restore() {
      setRoute(readRoute())
    }
    window.addEventListener('hashchange', restore)
    return () => window.removeEventListener('hashchange', restore)
  }, [])

  async function save(change: Change) {
    if (locked || busy) return
    setBusy(true)
    try {
      try {
        await api('model', 'PUT', change)
      } catch (err) {
        await refresh()
        if (err instanceof ApiError && err.status < 500) throw err
        throw Error(
          'Save outcome unknown. Reopen this role to check the current setting before trying again.',
        )
      }
      await refresh()
      if (location.hash === routeHash(route)) dismiss(stack.length)
      setNotice(label(change.next.role) + ' will use ' + change.next.model + ' on future runs.')
    } finally {
      setBusy(false)
    }
  }

  const view: View = { data, offline, navigate, open }
  const findActions: FindActions = {
    go: (next) => navigate(next),
    settings: toggleSettings,
    needsYou: () => openRequests({}),
    decision: (id) => openRequests({ decision: id }),
    task: (id) => open({ kind: 'task', id }),
    technical: (tool) =>
      goTo({ page: 'Settings', tasksTab: 'board', filter: 'All', technical: tool, stack: [] }),
    reports: openWeekReport,
    searchTasks: () => {
      navigate('Tasks')
      requestAnimationFrame(() => document.getElementById('find')?.focus())
    },
    refresh: async () => {
      await refresh()
      setNotice('Project refreshed.')
    },
  }
  const state = offline
    ? status === 'checking'
      ? 'Syncing'
      : 'Offline'
    : session.owner
      ? 'Live'
      : 'Read-only'
  return (
    <StudioShell
      inspecting={!!panel}
      page={page}
      title={decision ? 'Needs you' : undefined}
      navigate={navigate}
      state={state}
      offline={offline}
      onSettings={toggleSettings}
      onFind={() => setFinding(true)}
      plan={
        session.owner && !offline ? (
          <PlanControls plan={data.plan} refresh={refresh} />
        ) : (
          <PlanStatus plan={data.plan} offline={offline} />
        )
      }
      searchField={
        page === 'Models' ? (
          <DashboardSearch
            label="Search model assignments"
            placeholder="Search roles, models, providers"
            query={query}
            setQuery={setQuery}
          />
        ) : undefined
      }
      stamp={<ProjectStamp project={data.project} at={data.at} offline={offline} refresh={refresh} />}
      preferences={() =>
        session.owner ? null : <p>Read-only. To make changes, run nativ studio in a terminal.</p>
      }
    >
      {status === 'checking' && <Notice>Checking connection…</Notice>}
      {status === 'offline' && (
        <ConnectionNotice cause={failure(cause)} at={data.at} retry={() => void refresh()} />
      )}
      {cacheFailed && <Notice error>Cannot save the offline copy in this browser.</Notice>}
      {notice && <Notice onDismiss={() => setNotice('')}>{notice}</Notice>}
      <div key={page} className="page">
        {requests && (
          <InboxPanel
            view={view}
            owner={session.owner}
            requests={requests}
            returnTo={returnTo}
            onReturned={() => setReturnTo(undefined)}
            open={openRequests}
            leave={leaveRequests}
            overview={overviewFromRequests}
          />
        )}
        {!requests && page === 'Settings' && <LiveSettings session={session} offline={offline} />}
        {!requests && page === 'Overview' && <Overview view={view} />}
        {!requests && page === 'Agents' && (
          <div className="dashboard agent-board">
            <LiveDirectory view={view} query={query} clear={() => setQuery('')} />
          </div>
        )}
        {!requests && page === 'Tasks' && (
          <LiveTasks
            owner={session.owner}
            view={view}
            filter={filter}
            milestone={milestone ?? data.active ?? ''}
            tab={tasksTab}
            query={query}
            setQuery={setQuery}
            onChange={(filter, milestone, tab) => visit({ ...route, filter, milestone, tasksTab: tab })}
          />
        )}
        {!requests && page === 'Activity' && (
          <LiveActivity view={view} query={query} setQuery={setQuery} baseline={baseline} />
        )}
        {!requests && page === 'Models' && (
          <LiveModels
            view={view}
            session={session}
            query={query}
            clear={() => setQuery('')}
            refresh={refresh}
          />
        )}
      </div>
      {finding && (
        <Palette items={findItems(data, offline, findActions)} close={() => setFinding(false)} />
      )}
      {panel && (
        <Inspector
          label={parent ? titles[parent.kind] : requests ? 'Needs you' : page}
          editing={!!role}
          close={() => {
            if (!busy) dismiss(stack.length)
          }}
          back={() => {
            if (!busy) dismiss(1)
          }}
        >
          {offline && <Notice>Last update · {stamp(data.at)}</Notice>}
          {role ? (
            <ModelEditor key={role.role} initial={role} data={data} locked={locked} save={save} />
          ) : (
            <Details
              refresh={refresh}
              panel={panel}
              view={view}
              owner={session.owner}
              reviewDecision={(id) => openRequests({ decision: id })}
              onTabChange={(tab) => {
                if (panel.kind !== 'task' && panel.kind !== 'lane') return
                visit({ ...route, stack: [...stack.slice(0, -1), { ...panel, tab }] }, true)
              }}
            />
          )}
        </Inspector>
      )}
    </StudioShell>
  )
}
