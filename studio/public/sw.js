// Browsers that opened an earlier build still hold its worker; this one clears it and their caches.
// No page registers this file, so it runs only for those browsers and then removes itself.
self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      await Promise.all(names.map((name) => caches.delete(name)))
      await self.registration.unregister()
      const windows = await self.clients.matchAll({ type: 'window' })
      for (const client of windows) await client.navigate(client.url)
    })(),
  )
})
