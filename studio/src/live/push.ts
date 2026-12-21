import { api } from './client'

export const canNotify =
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

export async function setNotifications(enabled: boolean, key: string) {
  if (!canNotify) throw Error('Notifications are unavailable here.')
  if (enabled && (await Notification.requestPermission()) !== 'granted')
    throw Error('Allow notifications on this device to receive alerts.')
  const registration = await navigator.serviceWorker.getRegistration()
  if (!registration?.active) throw Error('Reopen Studio after installation to enable alerts.')
  const current = await registration.pushManager.getSubscription()
  if (!enabled) {
    await api('unsubscribe', 'POST')
    await current?.unsubscribe()
    return
  }
  if (current) await current.unsubscribe()
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: key,
  })
  try {
    await api('subscribe', 'POST', subscription.toJSON())
  } catch (err) {
    await subscription.unsubscribe()
    throw err
  }
}
