import { access } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { printCommands, runHost } from './run.ts'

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

  const host = await runHost({
    corePort,
    port,
    web: dist,
    origin: values.origin,
    contact: values.contact,
    interactive: true,
    signIn: false,
    banner: ({ project, url }) => {
      console.log('nativ Studio ·', project.replace(/[\u0000-\u001f\u007f]/g, ''), '·', url)
      printCommands()
    },
  })
  await host.closed
}

start().catch((err) => {
  console.error(err instanceof Error ? err.message : 'Studio could not start.')
  process.exitCode = 1
})
