import { createInterface } from 'node:readline/promises'
import { createServer } from 'node:net'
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
  // The saved private address and the port it was saved on.
  savedAddress?: { origin: string; port: number }
  // Saves a changed private address; the origin is null when it is cleared.
  saveAddress?: (origin: string | null, port: number) => Promise<void>
  contact?: string
  interactive: boolean
  signIn: boolean
  // Runs once the host listens and before the prompt appears.
  banner?: (info: HostInfo) => void
  // Receives a fresh sign-in link when the terminal's open command runs.
  onOpen?: (url: string) => void
}

export type HostInfo = {
  project: string
  url: string
  openUrl: string | null
  port: number
  // The private address when it is on.
  privateOrigin: string | null
  // The port of a saved address that is off on this run.
  savedPort: number | null
}

export type Host = HostInfo & {
  close: () => void
  closed: Promise<void>
}

const COMMANDS =
  'Commands: pair (viewer), owner (model changes), list, open (sign in on this computer), revoke <device|all>, quit.'

const PHONE_HINT = 'Phones connect in Settings, Devices.'

const CODE_HINT = 'Enter it in the browser of the other device, not here.'

// Answer for a line that is not a command; it never repeats a typed code.
export function promptAnswer(line: string) {
  if (/^\d{8}$/.test(line))
    return 'Enter the code in the browser of the device you want to pair. On this computer, type open instead.'
  return 'Use pair, owner, list, open, revoke <device|all>, or quit.'
}

function isFree(port: number) {
  return new Promise<boolean>((resolve, reject) => {
    const probe = createServer()
    probe.once('error', (err) => {
      if ((err as { code?: string }).code !== 'EADDRINUSE') return reject(err)
      resolve(false)
    })
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)))
  })
}

// Without a private origin the first free port from the requested one is used.
async function pickPort(port: number, origin?: string) {
  if (port === 0 || origin) return port
  for (let next = port; next <= port + 9; next++) {
    if (await isFree(next)) return next
  }
  throw Error(`Ports ${port} to ${port + 9} are all in use.`)
}

// With a private origin the port is fixed: the proxy keeps forwarding to this one port.
async function listen(server: ReturnType<typeof studioHost>, port: number, origin?: string) {
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => {
        server.removeListener('error', reject)
        resolve()
      })
    })
  } catch (err) {
    if ((err as { code?: string }).code !== 'EADDRINUSE' || !origin) throw err
    throw Error(
      `Port ${port} is already in use, and your private address points to it. ` +
        'Close the other Studio, or choose another port with -p and point your private ' +
        'address to that port.',
    )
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
  // The saved address is active only when the host listens on the port it was saved on.
  const chosen = await pickPort(options.port, options.origin)
  const saved = options.savedAddress
  const origin = options.origin ?? (saved?.port === chosen ? saved.origin : undefined)
  const save = options.saveAddress
  const server = studioHost({
    core,
    pairing,
    dist: options.web,
    origin,
    source: options.origin ? 'command' : 'saved',
    saved,
    onAddress: save && ((next) => save(next, boundPort(server))),
    push,
  })
  await listen(server, chosen, options.origin)

  const bound = boundPort(server)
  const url = 'http://127.0.0.1:' + bound
  const link = () => url + '/api/open?token=' + pairing.issueLink(grant)
  const openUrl = options.signIn ? link() : null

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
  const info = {
    project,
    url,
    openUrl,
    port: bound,
    privateOrigin: origin ?? null,
    savedPort: origin ? null : (saved?.port ?? null),
  }
  options.banner?.(info)
  if (options.interactive) void terminal({ core, pairing, grant, link, close, onOpen: options.onOpen })
  return { ...info, close, closed }
}

type Session = {
  core: Core
  pairing: Pairing
  grant?: string
  link: () => string
  close: () => void
  onOpen?: (url: string) => void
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

  function openLink() {
    const url = session.link()
    console.log('Sign-in link (single use, five minutes):', url)
    session.onOpen?.(url)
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
      openLink()
    } else if (line === 'pair' || line === 'owner') {
      await code(line === 'owner')
    } else console.log(promptAnswer(line))
  }
  prompt.close()
}

export function printCommands() {
  console.log(COMMANDS)
  console.log(PHONE_HINT)
}
