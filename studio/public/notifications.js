self.addEventListener('push', (event) => {
  event.waitUntil(
    self.registration.showNotification('nativ Studio', {
      body: 'A decision needs your attention.',
      icon: '/icon-192.png',
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const existing = windows.find((client) => new URL(client.url).origin === self.location.origin)
      if (existing) {
        await existing.focus()
        existing.postMessage({ type: 'review-requests' })
      } else await self.clients.openWindow('/?review=requests')
    })(),
  )
})
