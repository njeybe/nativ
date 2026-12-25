import { createInterface } from 'node:readline/promises'
import { createServer } from 'node:net'
import { Core, checkCoreVersion, readProjectName } from './core.ts'
import { Sessions } from './sessions.ts'
import { studioHost } from './server.ts'

export type HostOptions = {
  corePort: number
  launchLink?: string
  port: number
  // Absolute path of the folder with the built web files.
  web: string
  interactive: boolean
  // Runs once the host listens and before the prompt appears.
  banner?: (info: HostInfo) => void
  // Receives a fresh sign-in link when the terminal's open command runs.
  onOpen?: (url: string) => void
}

export type HostInfo = {
  project: string
  url: string
  openUrl: string
  port: number
}

export type Host = HostInfo & {
  close: () => void
  closed: Promise<void>
}

export const COMMANDS = 'Commands: open (sign in on this computer), quit.'

export const UNKNOWN_LINE = 'Use open to sign in on this computer, or quit.'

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

// The first free port from the requested one is used.
async function pickPort(port: number) {
  if (port === 0) return port
  for (let next = port; next <= port + 9; next++) {
    if (await isFree(next)) return next
  }
  throw Error(`Ports ${port} to ${port + 9} are all in use.`)
}

async function listen(server: ReturnType<typeof studioHost>, port: number) {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject)
      resolve()
    })
  })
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
  const sessions = new Sessions()
  const server = studioHost({ core, sessions, dist: options.web })
  await listen(server, await pickPort(options.port))

  const bound = boundPort(server)
  const url = 'http://127.0.0.1:' + bound
  const link = () => url + '/api/open?token=' + sessions.issueLink(grant)

  let finish = () => {}
  const closed = new Promise<void>((resolve) => {
    finish = resolve
  })
  let done = false
  const close = () => {
    if (done) return
    done = true
    sessions.clear()
    server.close()
    server.closeAllConnections()
    finish()
  }
  const info = { project, url, openUrl: link(), port: bound }
  options.banner?.(info)
  if (options.interactive) void terminal({ close, link, onOpen: options.onOpen })
  return { ...info, close, closed }
}

type Shell = {
  close: () => void
  link: () => string
  onOpen?: (url: string) => void
}

async function terminal(session: Shell) {
  const prompt = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: true,
    historySize: 0,
  })
  prompt.on('SIGINT', () => prompt.close())
  let ended = false
  prompt.once('close', () => {
    ended = true
    session.close()
  })

  function openLink() {
    const url = session.link()
    console.log('Sign-in link (single use, five minutes):', url)
    session.onOpen?.(url)
  }

  while (!ended) {
    let line: string
    try {
      line = (await prompt.question('studio> ')).trim()
    } catch {
      break
    }
    if (line === 'quit') break
    if (line === 'open') openLink()
    else console.log(UNKNOWN_LINE)
  }
  prompt.close()
}

export function printCommands() {
  console.log(COMMANDS)
}
