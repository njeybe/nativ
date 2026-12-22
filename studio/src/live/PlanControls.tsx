import { useState } from 'react'
import { Pause, Play, Square } from 'lucide-react'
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
  idle: { action: 'run', label: 'Run plan', Icon: Play },
  running: { action: 'pause', label: 'Pause plan', Icon: Pause },
  paused: { action: 'resume', label: 'Resume plan', Icon: Play },
}

export function PlanControls({ plan, refresh }: { plan: PlanState; refresh: Refresh }) {
  const { busy, send, notice } = useControl(refresh)
  const [confirm, setConfirm] = useState<'plan' | 'agents'>()
  const next = plan.state === 'stopping' ? undefined : actions[plan.state]
  const canStop = plan.state === 'running' || plan.state === 'paused'
  const agents = confirm === 'agents'
  const close = () => setConfirm(undefined)
  function stop() {
    close()
    if (agents) void send('agents/stop', {}, 'Stop requested for chat agents.')
    else if (canStop) void send('plan', { action: 'stop' }, 'Stop requested for the plan.')
  }

  return (
    <section aria-label="Plan controls" style={{ marginBottom: 'var(--space-3)' }}>
      <div className="flex" style={{ flexWrap: 'wrap' }}>
        <b aria-live="polite">Plan {plan.afterStep ? 'pausing after this step' : plan.state}</b>
        {next && (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => void send('plan', { action: next.action }, next.label + ' requested.')}
          >
            <next.Icon size={16} /> {next.label}
          </Button>
        )}
        <Button variant="secondary" disabled={!canStop || busy} onClick={() => setConfirm('plan')}>
          <Square size={16} /> Stop plan
        </Button>
        <Button
          style={{ marginInlineStart: 'auto' }}
          disabled={busy}
          onClick={() => setConfirm('agents')}
        >
          Stop chat agents
        </Button>
      </div>
      {notice}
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
