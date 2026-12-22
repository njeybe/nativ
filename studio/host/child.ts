import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { printCommands, runHost, type Host } from './run.ts'

const port = z.number().int().min(0).max(65535)
const start = z.strictObject({
  type: z.literal('start'),
  corePort: port.min(1),
  launchLink: z.string().nullable(),
  port,
  web: z.string().min(1),
  origin: z.string().optional(),
  contact: z.string().optional(),
  interactive: z.boolean(),
})
const stop = z.strictObject({ type: z.literal('stop') })
const message = z.discriminatedUnion('type', [start, stop])

const send = process.send?.bind(process)
if (!send) {
  console.log('The Studio host is started by nativ studio. Run nativ studio instead.')
  process.exit(1)
}

let host: Host | undefined
let started = false

function fail(text: string) {
  send?.({ type: 'failed', message: text }, () => process.exit(1))
}

function stopHost() {
  host?.close()
  process.exit(0)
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
      contact: input.contact,
      interactive: input.interactive,
      signIn: true,
      banner: ({ project, url, openUrl }) => {
        console.log('nativ Studio ·', project.replace(/[\u0000-\u001f\u007f]/g, ''), '·', url)
        if (openUrl) console.log('Sign in:', openUrl)
        if (input.interactive) printCommands()
        send?.({ type: 'ready', url, openUrl })
      },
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
  if (parsed.data.type === 'stop') return stopHost()
  if (started) return
  started = true
  void launch(parsed.data)
})
process.on('disconnect', stopHost)
process.on('SIGTERM', stopHost)
