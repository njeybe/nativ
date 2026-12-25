import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { printCommands, runHost, type Host, type HostInfo } from './run.ts'

const port = z.number().int().min(0).max(65535)
const start = z.strictObject({
  type: z.literal('start'),
  corePort: port.min(1),
  launchLink: z.string().nullable(),
  port,
  web: z.string().min(1),
  origin: z.string().optional(),
  savedAddress: z.strictObject({ origin: z.string().min(1), port }).optional(),
  contact: z.string().optional(),
  interactive: z.boolean(),
})
const stop = z.strictObject({ type: z.literal('stop') })
const addressSaved = z.strictObject({
  type: z.literal('address-saved'),
  id: z.number().int(),
  ok: z.boolean(),
})
const message = z.discriminatedUnion('type', [start, stop, addressSaved])

// The parent answers within five seconds; without an answer the address is not saved.
const ADDRESS_WAIT_MS = 5000
const ADDRESS_NOT_SAVED = 'The address was not saved.'

const send = process.send?.bind(process)
if (!send) {
  console.log('The Studio host is started by nativ studio. Run nativ studio instead.')
  process.exit(1)
}

let host: Host | undefined
let started = false
let addressId = 0
const pendingAddress = new Map<number, (ok: boolean) => void>()

function fail(text: string) {
  send?.({ type: 'failed', message: text }, () => process.exit(1))
}

function stopHost() {
  host?.close()
  process.exit(0)
}

// Asks the parent to save the address; it takes effect only when the parent confirms.
function saveAddress(origin: string | null, port: number) {
  const id = ++addressId
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingAddress.delete(id)
      reject(Error(ADDRESS_NOT_SAVED))
    }, ADDRESS_WAIT_MS)
    pendingAddress.set(id, (ok) => {
      clearTimeout(timer)
      if (ok) resolve()
      else reject(Error(ADDRESS_NOT_SAVED))
    })
    send?.({ type: 'address', id, origin, port })
  })
}

function answerAddress(reply: z.infer<typeof addressSaved>) {
  const pending = pendingAddress.get(reply.id)
  pendingAddress.delete(reply.id)
  pending?.(reply.ok)
}

// The sign-in link replaces the plain address, which does not sign in on its own.
function printBanner(info: HostInfo, interactive: boolean) {
  const project = info.project.replace(/[\u0000-\u001f\u007f]/g, '')
  if (info.openUrl) {
    console.log('nativ Studio ·', project)
    console.log('Sign in:', info.openUrl)
    console.log('The link works once, for five minutes. Type open for a new one.')
  } else console.log('nativ Studio ·', project, '·', info.url)
  if (info.privateOrigin) console.log('Phone access:', info.privateOrigin)
  if (info.savedPort !== null)
    console.log(
      `Phone access is off: your private address points to port ${info.savedPort}, ` +
        `and this Studio uses port ${info.port}.`,
    )
  if (interactive) printCommands()
}

async function launch(input: z.infer<typeof start>) {
  const launchLink = input.launchLink ?? undefined
  try {
    await access(join(input.web, 'index.html')).catch(() => {
      throw Error('The Studio files are missing.')
    })
    host = await runHost({
      corePort: input.corePort,
      launchLink,
      port: input.port,
      web: input.web,
      origin: input.origin,
      savedAddress: input.savedAddress,
      saveAddress,
      contact: input.contact,
      interactive: input.interactive,
      signIn: true,
      banner: (info) => {
        printBanner(info, input.interactive)
        send?.({ type: 'ready', url: info.url, openUrl: info.openUrl })
      },
      onOpen: (url) => send?.({ type: 'open', url }),
    })
  } catch (err) {
    const text = err instanceof Error ? err.message : 'Studio could not start.'
    // The launch link is never echoed, even inside someone else's error text.
    const key = launchLink && URL.canParse(launchLink) ? new URL(launchLink).searchParams.get('key') : null
    const hidden = launchLink && (text.includes(launchLink) || (key && text.includes(key)))
    return fail(hidden ? 'Studio could not start.' : text)
  }
  await host.closed
  process.exit(0)
}

process.on('message', (raw) => {
  const parsed = message.safeParse(raw)
  if (!parsed.success) return fail('The Studio host got an unreadable message.')
  const data = parsed.data
  if (data.type === 'stop') return stopHost()
  if (data.type === 'address-saved') return answerAddress(data)
  if (started) return
  started = true
  void launch(data)
})
process.on('disconnect', stopHost)
process.on('SIGTERM', stopHost)
