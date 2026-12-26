import { useEffect, useState, type KeyboardEvent } from 'react'
import { z } from 'zod'
import { Button } from '../../components/ui/Button'
import { FormField } from '../../components/ui/FormField'
import { Notice } from '../../components/ui/Notice'
import { Sheet } from '../../components/ui/Sheet'
import { api } from '../client'
import { tone } from '../tasks/TaskBoard'
import type { Lane } from '../contract'
import type { View } from '../view'

export interface Member {
  role: string
  name: string
  purpose: string
  line: string
  status: string
  lane?: Lane
}

interface Props {
  view: View
  member: Member
  onClose: () => void
}

const agentsReply = z.object({
  agents: z.array(z.object({ key: z.string(), role: z.string(), taskId: z.string().nullable() })),
})
const messageSchema = z.object({
  id: z.string(),
  at: z.string(),
  text: z.string(),
  deliveredAt: z.string().nullable(),
  deliveredStep: z.number().nullable(),
})
const inboxReply = z.object({ messages: z.array(messageSchema) })
const sendReply = z.object({ message: messageSchema })

type Message = z.infer<typeof messageSchema>
type Load = 'loading' | 'ready' | 'ended' | 'ambiguous' | 'error'

type LiveAgent = { key: string; role: string; taskId: string | null }

// One live agent for this job is the only one messaged; several are refused rather than guessed.
export function liveAgentKey(agents: LiveAgent[], role: string, task: string | null | undefined) {
  const byRole = agents.filter((agent) => agent.role === role)
  const matches = task === undefined ? byRole : byRole.filter((agent) => agent.taskId === task)
  if (matches.length === 1) return { key: matches[0].key, load: 'ready' as const }
  return { key: undefined, load: matches.length ? ('ambiguous' as const) : ('ended' as const) }
}

export function deliveryText(message: Message) {
  if (message.deliveredStep !== null) return `Read at step ${message.deliveredStep}`
  if (message.deliveredAt !== null) return 'Delivered'
  return 'Sent · Waiting for the next step'
}

export function MessageAgent({ view, member, onClose }: Props) {
  const [load, setLoad] = useState<Load>('loading')
  const [key, setKey] = useState<string>()
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState('')
  const [attempt, setAttempt] = useState(0)
  const offline = view.offline
  const job = member.name

  const { role: jobRole, lane } = member
  useEffect(() => {
    setLoad('loading')
    async function read() {
      try {
        const agents = agentsReply.parse(await api('agents')).agents
        const found = liveAgentKey(agents, jobRole, lane?.task)
        setKey(found.key)
        if (!found.key) return setLoad(found.load)
        const query = 'inbox?agent=' + encodeURIComponent(found.key)
        setMessages(inboxReply.parse(await api(query)).messages)
        setLoad('ready')
      } catch {
        setLoad('error')
      }
    }
    read()
  }, [jobRole, lane?.task, attempt])

  async function send() {
    if (!key || sending || !draft.trim()) return
    setSending(true)
    setNotice('')
    try {
      const reply = sendReply.parse(await api('inbox', 'POST', { agent: key, text: draft }))
      setMessages([...messages, reply.message])
      setDraft('')
    } catch {
      setNotice("Couldn't send. Your message is still here.")
    } finally {
      setSending(false)
    }
  }

  function sendFromKeyboard(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
    event.preventDefault()
    send()
  }

  const canWrite = load === 'ready' && !offline && !sending

  return (
    <Sheet
      labelledBy="agent-sheet-title"
      backLabel="Agents"
      onBack={onClose}
      onClose={onClose}
    >
      <h2 id="agent-sheet-title" tabIndex={-1}>
        {member.name}
      </h2>
      <p>{member.purpose}</p>
      <div className="agent-now">
        <b>Current work</b>
        <p>{member.line}</p>
        <span className="agent-state" data-tone={tone(member.status)}>
          {member.status}
        </span>
      </div>
      {load === 'ended' && <p className="agent-ended">This work session has ended.</p>}
      {load === 'ambiguous' && (
        <Notice error>Can't tell which run this is. Messages are paused.</Notice>
      )}
      {load === 'error' && (
        <Notice error>
          Couldn't load messages.
          <Button variant="link" onClick={() => setAttempt(attempt + 1)}>
            Try again
          </Button>
        </Notice>
      )}
      {load === 'ready' && (
        <>
          {messages.length ? (
            <ol className="agent-messages">
              {messages.map((message) => (
                <li key={message.id}>
                  <p>{message.text}</p>
                  <small>{deliveryText(message)}</small>
                </li>
              ))}
            </ol>
          ) : (
            <p className="agent-none">No messages yet</p>
          )}
          <div className="agent-compose">
            <FormField label={`Message to ${job}`} layout="stacked">
              {(control) => (
                <textarea
                  {...control}
                  maxLength={2000}
                  rows={4}
                  value={draft}
                  disabled={!canWrite}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={sendFromKeyboard}
                />
              )}
            </FormField>
            {notice && <Notice error>{notice}</Notice>}
            <Button
              className="send-message"
              variant="primary"
              disabled={!canWrite || !draft.trim()}
              onClick={send}
            >
              Send message
            </Button>
          </div>
        </>
      )}
    </Sheet>
  )
}
