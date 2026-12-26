import { test, expect } from '@playwright/test'
import { preview, type PreviewServer } from 'vite'

// What an earlier build registered: it caches the shell when it installs.
const oldWorker = `
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open('old-shell').then((cache) => cache.add('/')))
})
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
`
let serveOldWorker = true
let server: PreviewServer
let origin: string

test.beforeAll(async () => {
  server = await preview({
    preview: { host: '127.0.0.1', port: 0 },
    logLevel: 'silent',
    plugins: [
      {
        name: 'old-worker',
        configurePreviewServer(app) {
          app.middlewares.use((req, res, next) => {
            if (!serveOldWorker || req.url !== '/sw.js') return next()
            res.setHeader('Content-Type', 'text/javascript')
            res.end(oldWorker)
          })
        },
      },
    ],
  })
  origin = server.resolvedUrls!.local[0]
})
test.afterAll(async () => {
  await server?.close()
})

test('an old caching worker is removed and the live Studio opens', async ({ page }) => {
  await page.goto(origin + '/live')
  await expect(page.locator('body')).toContainText('Can’t reach Studio.')
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js')
    await navigator.serviceWorker.ready
  })
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true)

  serveOldWorker = false
  const reloaded = page.waitForEvent('framenavigated')
  await page.evaluate(() => {
    void navigator.serviceWorker.getRegistration().then((registration) => registration?.update())
  })
  await reloaded

  await expect(page.locator('body')).toContainText('Can’t reach Studio.')
  const registrations = await page.evaluate(
    async () => (await navigator.serviceWorker.getRegistrations()).length,
  )
  expect(registrations).toBe(0)
  const names = await page.evaluate(() => caches.keys())
  expect(names).not.toContain('old-shell')
})
