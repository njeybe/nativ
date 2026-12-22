import type { PushSubscription } from 'web-push'
import { z } from 'zod'
import { HostError } from './core.ts'
import type { Device } from './pairing.ts'
import type { RequestCard } from '../src/live/contract.ts'

const allowed = ['web.push.apple.com', 'fcm.googleapis.com', 'updates.push.services.mozilla.com']
const subscription = z.object({
  endpoint: z
    .string()
    .max(2048)
    .url()
    .refine((value) => {
      if (!URL.canParse(value)) return false
      const url = new URL(value)
      return (
        url.protocol === 'https:' &&
        !url.port &&
        !url.username &&
        !url.password &&
        !url.hash &&
        (allowed.includes(url.hostname) || url.hostname.endsWith('.notify.windows.com'))
      )
    }),
  keys: z.object({
    auth: z.string().regex(/^[\w-]{22}$/),
    p256dh: z.string().regex(/^[\w-]{87}$/),
  }),
})

const missingPackage =
  'Decision alerts need the web-push package. Install it with npm install -g web-push, ' +
  'or start without --contact.'

// web-push is optional, so it loads only when alerts are asked for.
async function loadWebPush() {
  try {
    return (await import('web-push')).default
  } catch (err) {
    if ((err as { code?: string }).code === 'ERR_MODULE_NOT_FOUND') throw Error(missingPackage)
    throw err
  }
}

export async function pushService(subject: string) {
  if (!/^mailto:[^@\s]+@[^@\s]+$/.test(subject)) throw Error('Provide a mailto: contact for Web Push.')
  const webPush = await loadWebPush()
  const keys = webPush.generateVAPIDKeys()
  return {
    publicKey: keys.publicKey,
    send: async (sub: PushSubscription) => {
      await webPush.sendNotification(sub, '{}', {
        vapidDetails: { ...keys, subject },
        TTL: 120,
        timeout: 8000,
      })
    },
  }
}

export function subscribe(device: Device, input: unknown, requests: RequestCard[]) {
  const parsed = subscription.safeParse(input)
  if (!parsed.success) throw new HostError(400, 'Unsupported push subscription.')
  device.subscription = parsed.data
  device.seen = new Set(requests.map((r) => r.id))
}

export async function notify(
  device: Device,
  requests: RequestCard[],
  send: (sub: PushSubscription) => Promise<void>,
) {
  const { subscription, seen } = device
  if (!subscription || !seen || !device.ownerCookie || device.expires <= Date.now()) return
  for (const item of requests) {
    if (seen.has(item.id) || device.subscription !== subscription) continue
    seen.add(item.id)
    try {
      await send(subscription)
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode
      if (status === 404 || status === 410) {
        device.subscription = undefined
        return
      }
      seen.delete(item.id)
      console.warn('Notification delivery failed. Studio will retry while the request is open.')
    }
  }
}
