import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Eye, Pause, Play, Square } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Dialog } from '../components/ui/Dialog'
import { Notice } from '../components/ui/Notice'
import { api, ApiError } from './client'
import type { PlanState } from './contract'

type Refresh = () => Promise<unknown>

export function useControl(refresh: Refresh) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ message: string; error?: boolean }>()

  async function send(path: string, body: unknown, success: string) {
    if (busy || !navigator.onLine) return
    setBusy(true)
    setResult(undefined)
    try {
      const reply = (await api(path, 'POST', body)) as { message?: string | null }
      setResult({ message: reply.message || success })
    } catch (error) {
      setResult({
        error: true,
        message:
          error instanceof ApiError && error.status < 500
            ? error.message
            : 'Reply lost. Check the latest activity before trying again.',
      })
    } finally {
      await refresh()
      setBusy(false)
    }
  }

  const notice = result && (
    <Notice error={result.error} onDismiss={() => setResult(undefined)}>
      {result.message}
    </Notice>
  )
  return { busy, send, notice }
}

const actions = {
  idle: { action: 'run', label: 'Run plan', short: 'Run', Icon: Play },
  running: { action: 'pause', label: 'Pause plan', short: 'Pause', Icon: Pause },
  paused: { action: 'resume', label: 'Resume plan', short: 'Resume', Icon: Play },
}

function useMedia(query: string) {
  const [matches, setMatches] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const list = matchMedia(query)
    const update = () => setMatches(list.matches)
    update()
    list.addEventListener('change', update)
    return () => list.removeEventListener('change', update)
  }, [query])
  return matches
}

function stateText(plan: PlanState) {
  return plan.afterStep ? 'pausing after this step' : plan.state
}

export function PlanStatus({ plan, offline }: { plan: PlanState; offline: boolean }) {
  const text = offline ? 'Plan was ' + plan.state : 'Plan ' + stateText(plan)
  return (
    <span className="plan-state" role="group" aria-label="Plan state">
      {!offline && <Eye size={16} aria-hidden="true" />}
      <b>{text}</b>
    </span>
  )
}

function PlanDot({ plan }: { plan: PlanState }) {
  let tone = 'warn'
  if (plan.state === 'running' && !plan.afterStep) tone = 'good'
  if (plan.state === 'idle') tone = 'idle'
  return <i className={'plan-dot ' + tone} aria-hidden="true" />
}

interface Item {
  label: string
  Icon?: typeof Play
  disabled: boolean
  run: () => void
}

function MenuItems({ items }: { items: Item[] }) {
  return (
    <div className="plan-items">
      {items.map((item) => (
        <Button key={item.label} disabled={item.disabled} onClick={item.run}>
          {item.Icon && <item.Icon size={16} />} {item.label}
        </Button>
      ))}
    </div>
  )
}

export function PlanControls({ plan, refresh }: { plan: PlanState; refresh: Refresh }) {
  const { busy, send, notice } = useControl(refresh)
  const [confirm, setConfirm] = useState<'plan' | 'agents'>()
  const [menu, setMenu] = useState(false)
  const wide = useMedia('(min-width: 1161px)')
  const narrow = useMedia('(max-width: 680px)')
  const root = useRef<HTMLElement>(null)
  const anchor = useRef<HTMLButtonElement>(null)
  const pausing = plan.state === 'running' && plan.afterStep
  const next = plan.state === 'stopping' || pausing ? undefined : actions[plan.state]
  const canStop = plan.state === 'running' || plan.state === 'paused'
  const agents = confirm === 'agents'

  useEffect(() => {
    if (!menu || narrow) return
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setMenu(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [menu, narrow])

  function refocus() {
    requestAnimationFrame(() => anchor.current?.focus({ preventScroll: true }))
  }
  function close() {
    setConfirm(undefined)
    refocus()
  }
  function stop() {
    setConfirm(undefined)
    refocus()
    if (agents) void send('agents/stop', {}, 'Stop requested for chat agents.')
    else if (canStop) void send('plan', { action: 'stop' }, 'Stop requested for the plan.')
  }
  function pick(action: () => void) {
    setMenu(false)
    action()
  }
  function runNext() {
    if (next) void send('plan', { action: next.action }, next.label + ' requested.')
  }

  const items: Item[] = [
    ...(next && !wide
      ? [{ label: next.label, Icon: next.Icon, disabled: busy, run: () => pick(runNext) }]
      : []),
    {
      label: 'Stop plan',
      Icon: Square,
      disabled: !canStop || busy,
      run: () => pick(() => setConfirm('plan')),
    },
    {
      label: 'Stop chat agents',
      disabled: busy,
      run: () => pick(() => setConfirm('agents')),
    },
  ]
  const text = 'Plan ' + stateText(plan)
  let trigger: ReactNode
  if (wide) {
    trigger = (
      <div className="plan-pill glass">
        <PlanDot plan={plan} />
        <b aria-live="polite">{text}</b>
        {next && (
          <>
            <span className="plan-divider" aria-hidden="true" />
            <Button
              className="plan-run"
              aria-label={next.label}
              disabled={busy}
              onClick={runNext}
            >
              <next.Icon size={16} /> {next.short}
            </Button>
          </>
        )}
        <Button
          ref={anchor}
          className="plan-more"
          aria-label="Plan actions"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          <ChevronDown size={16} />
        </Button>
      </div>
    )
  } else {
    trigger = (
      <div className="plan-pill glass">
        <Button
          ref={anchor}
          className="plan-status"
          aria-label={text + ' · Plan actions'}
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          <PlanDot plan={plan} />
          <span aria-live="polite">{text}</span>
          <ChevronDown size={15} />
        </Button>
      </div>
    )
  }

  return (
    <section
      ref={root}
      className="plan-controls"
      aria-label="Plan controls"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !menu || narrow) return
        event.stopPropagation()
        setMenu(false)
        refocus()
      }}
    >
      {trigger}
      {menu && !narrow && (
        <div className="plan-menu card">
          <MenuItems items={items} />
        </div>
      )}
      {menu && narrow && (
        <Dialog
          label="Plan actions"
          className="plan-sheet"
          onClose={() => {
            setMenu(false)
            refocus()
          }}
        >
          <div className="card">
            <h2>{text}</h2>
            <MenuItems items={items} />
            <Button
              onClick={() => {
                setMenu(false)
                refocus()
              }}
            >
              Cancel
            </Button>
          </div>
        </Dialog>
      )}
      {notice && <div className="plan-notice">{notice}</div>}
      {confirm && (
        <Dialog labelledBy="stop-title" onClose={close}>
          <div className="card" style={{ maxWidth: '26rem' }}>
            <h2 id="stop-title">{agents ? 'Stop chat agents?' : 'Stop plan?'}</h2>
            <p>
              {agents
                ? 'All chat agents will be asked to stop. The plan and background runners keep running.'
                : 'Stop the plan queue. Chat agents and independent background runners keep running.'}
            </p>
            <div className="flex" style={{ flexWrap: 'wrap' }}>
              <Button onClick={close}>Cancel</Button>
              <Button variant="primary" disabled={!agents && !canStop} onClick={stop}>
                {agents ? 'Stop chat agents' : 'Stop plan'}
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  )
}
