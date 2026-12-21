import { access } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { Core, checkCoreVersion } from './core.ts'
import { Pairing } from './pairing.ts'
import { studioHost } from './server.ts'
import { pushService } from './alerts.ts'
import { tasksResponse } from '../../src/modules/studio-api/index.ts'
import { projectName } from './project.ts'

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: '4790' },
    'core-port': { type: 'string', default: '4983' },
    origin: { type: 'string' },
    contact: { type: 'string' },
    help: { type: 'boolean' },
  },
})

async function start() {
  if (values.help) {
    console.log(
      'npm run host -- [--core-port 4983] [--port 4790] [--origin https://private-host] [--contact mailto:you@example.com]',
    )
    return
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw Error('Pairing requires an interactive host terminal.')
  const dist = fileURLToPath(new URL('../dist/', import.meta.url))
  await access(dist + 'index.html').catch(() => {
    throw Error('Run npm run build before starting Studio.')
  })
  const port = Number(values.port)
  const corePort = Number(values['core-port'])
  if ([port, corePort].some((n) => !Number.isInteger(n) || n < 1 || n > 65535) || port === corePort)
    throw Error('Choose different valid Studio and Core ports.')

  await checkCoreVersion('http://127.0.0.1:' + corePort)
  const project = await fetch('http://127.0.0.1:' + corePort + '/api/pipeline/tasks', {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  })
    .then((response) => response.json())
    .then((raw) => projectName(tasksResponse.parse(raw)))
    .catch(() => {
      throw Error('Start nativ studio on the host and check --core-port.')
    })
  const core = new Core(corePort, project)
  const pairing = new Pairing()
  const push = values.contact ? pushService(values.contact) : undefined
  const server = studioHost({ core, pairing, dist, origin: values.origin, push })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  const url = values.origin ?? 'http://127.0.0.1:' + port
  console.log('nativ Studio ·', project.replace(/[\u0000-\u001f\u007f]/g, ''), '·', url)
  console.log('Commands: pair (viewer), owner (model changes), list, revoke <device|all>, quit.')
  let muted = false
  const output = new Writable({
    write(chunk, _enc, done) {
      if (!muted) process.stdout.write(chunk)
      done()
    },
  })
  const terminal = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 })
  terminal.on('SIGINT', () => terminal.close())
  terminal.once('close', () => {
    pairing.revoke('all')
    server.close()
    server.closeAllConnections()
  })
  while (server.listening) {
    const line = (await terminal.question('studio> ')).trim()
    if (line === 'quit') break
    if (line === 'list') {
      for (const d of pairing.active())
        console.log(d.id, d.ownerCookie ? 'Owner' : 'Viewer', new Date(d.expires).toLocaleString())
    } else if (line.startsWith('revoke ')) {
      pairing.revoke(line.slice(7).trim())
    } else if (line === 'pair' || line === 'owner') {
      let grant: string | undefined
      if (line === 'owner') {
        console.log(
          'This device can change future models and effort. Enter the Core launch link here. Input is hidden.',
        )
        muted = true
        try {
          grant = await core.authorize((await terminal.question('')).trim())
        } catch {
          console.log('Owner access refused. Check the interactive Core launch link.')
          continue
        } finally {
          muted = false
        }
      }
      console.log(
        line === 'owner' ? 'Owner' : 'Viewer',
        '· One-time code',
        pairing.issue(grant),
        '· Expires in two minutes.',
      )
    } else console.log('Use pair, owner, list, revoke <device|all>, or quit.')
  }
  terminal.close()
}

start().catch((err) => {
  console.error(err instanceof Error ? err.message : 'Studio could not start.')
  process.exitCode = 1
})
