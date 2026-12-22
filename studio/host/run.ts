import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { Core, checkCoreVersion, readProjectName } from './core.ts'
import { Pairing } from './pairing.ts'
import { studioHost } from './server.ts'
import { pushService } from './alerts.ts'

export type HostOptions = {
  corePort: number
  launchLink?: string
  port: number
  // Absolute path of the folder with the built web files.
  web: string
  origin?: string
  contact?: string
  interactive: boolean
  signIn: boolean
  // Runs once the host listens and before the prompt appears.
  banner?: (info: HostInfo) => void
}

export type HostInfo = { project: string; url: string; openUrl: string | null }

export type Host = HostInfo & {
  close: () => void
  closed: Promise<void>
}

const COMMANDS = 'Commands: pair (viewer), owner (model changes), list, open, revoke <device|all>, quit.'

const CODE_HINT = 'Enter it in the browser of the other device, not here.'

// Answer for a line that is not a command; it never repeats a typed code.
export function promptAnswer(line: string) {
  if (/^\d{8}$/.test(line))
    return 'Enter the code in the browser of the device you want to pair. On this computer, type open instead.'
  return 'Use pair, owner, list, open, revoke <device|all>, or quit.'
}

// With a private origin the port is fixed: the proxy keeps forwarding to this one port.
async function listen(server: ReturnType<typeof studioHost>, port: number, origin?: string) {
  const last = port === 0 || origin ? port : port + 9
  for (let next = port; ; next++) {
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(next, '127.0.0.1', () => {
          server.removeListener('error', reject)
          resolve()
        })
      })
      return
    } catch (err) {
      if ((err as { code?: string }).code !== 'EADDRINUSE') throw err
      if (origin)
        throw Error(
          `Port ${port} is already in use, and your private address points to it. ` +
            'Close the other Studio, or choose another port with -p and point your private ' +
            'address to that port.',
        )
      if (next >= last) throw err
    }
  }
}

function boundPort(server: ReturnType<typeof studioHost>) {
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Studio could not start.')
  return address.port
}

export async function runHost(options: HostOptions): Promise<Host> {
  const coreOrigin = 'http://127.0.0.1:' + options.corePort
  await checkCoreVersion(coreOrigin)
  const project = await readProjectName(coreOrigin)
  const core = new Core(options.corePort, project)
  const grant = options.launchLink ? await core.authorize(options.launchLink) : undefined
  const pairing = new Pairing()
  const push = options.contact ? await pushService(options.contact) : undefined
  const server = studioHost({ core, pairing, dist: options.web, origin: options.origin, push })
  await listen(server, options.port, options.origin)

  const url = options.origin ?? 'http://127.0.0.1:' + boundPort(server)
  const link = () => url + '/api/open?token=' + pairing.issueLink(grant)
  const openUrl = options.signIn && !options.origin ? link() : null

  let finish = () => {}
  const closed = new Promise<void>((resolve) => {
    finish = resolve
  })
  let done = false
  const close = () => {
    if (done) return
    done = true
    pairing.revoke('all')
    server.close()
    server.closeAllConnections()
    finish()
  }
  const info = { project, url, openUrl }
  options.banner?.(info)
  if (options.interactive) void terminal({ core, pairing, grant, origin: options.origin, link, close })
  return { ...info, close, closed }
}

type Session = {
  core: Core
  pairing: Pairing
  grant?: string
  origin?: string
  link: () => string
  close: () => void
}

async function terminal(session: Session) {
  const { core, pairing, grant } = session
  let muted = false
  const output = new Writable({
    write(chunk, _enc, done) {
      if (!muted) process.stdout.write(chunk)
      done()
    },
  })
  const prompt = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 })
  prompt.on('SIGINT', () => prompt.close())
  let ended = false
  prompt.once('close', () => {
    ended = true
    session.close()
  })

  async function pasted() {
    console.log(
      'This device can change future models and effort. Enter the Core launch link here. Input is hidden.',
    )
    muted = true
    try {
      return await core.authorize((await prompt.question('')).trim())
    } catch {
      console.log('Owner access refused. Check the interactive Core launch link.')
      return undefined
    } finally {
      muted = false
    }
  }

  async function code(owner: boolean) {
    const access = owner ? (grant ?? (await pasted())) : undefined
    if (owner && !access) return
    console.log(owner ? 'Owner' : 'Viewer', '· One-time code', pairing.issue(access), '· Expires in two minutes.')
    console.log(CODE_HINT)
  }

  while (!ended) {
    let line: string
    try {
      line = (await prompt.question('studio> ')).trim()
    } catch {
      break
    }
    if (line === 'quit') break
    if (line === 'list') {
      for (const d of pairing.active())
        console.log(d.id, d.ownerCookie ? 'Owner' : 'Viewer', new Date(d.expires).toLocaleString())
    } else if (line.startsWith('revoke ')) {
      pairing.revoke(line.slice(7).trim())
    } else if (line === 'open') {
      if (session.origin) console.log('Sign-in links are for this computer. Use pair or owner instead.')
      else console.log('Sign-in link (single use, five minutes):', session.link())
    } else if (line === 'pair' || line === 'owner') {
      await code(line === 'owner')
    } else console.log(promptAnswer(line))
  }
  prompt.close()
}

export function printCommands() {
  console.log(COMMANDS)
}
