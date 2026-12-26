import { createInterface } from 'node:readline'
import { createServer } from 'node:net'
import { Core, checkCoreVersion, readProjectName } from './core.ts'
import { Sessions } from './sessions.ts'
import { Confirm } from './confirm.ts'
import { studioHost } from './server.ts'

export type HostOptions = {
  corePort: number
  launchLink?: string
  port: number
  // Absolute path of the folder with the built web files.
  web: string
  interactive: boolean
  // Prints one line in the terminal that runs Studio; key codes go only here.
  printLine?: (line: string) => void
  // Runs once the host listens.
  banner?: (info: HostInfo) => void
  // Receives a fresh sign-in link each time Enter is pressed in the terminal.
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
  const confirm = options.interactive && options.printLine ? new Confirm(options.printLine) : undefined
  const server = studioHost({ core, sessions, dist: options.web, confirm })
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
  if (options.interactive) terminal({ close, link, onOpen: options.onOpen })
  return { ...info, close, closed }
}

type Shell = {
  close: () => void
  link: () => string
  onOpen?: (url: string) => void
}

// Enter sends a new sign-in link, and any other typed text does nothing.
// Ctrl+C, a closed terminal and the end of input stop Studio.
function terminal(session: Shell) {
  const input = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: true,
    historySize: 0,
  })
  input.on('SIGINT', () => input.close())
  input.once('close', () => session.close())
  input.on('line', () => session.onOpen?.(session.link()))
}
