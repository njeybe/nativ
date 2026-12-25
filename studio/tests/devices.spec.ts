import { test, expect, type Browser, type Page } from '@playwright/test'
import { fixture } from './fixture.ts'

let host: Awaited<ReturnType<typeof fixture>>

test.beforeEach(async () => {
  host = await fixture()
})
test.afterEach(() => host.close())

// The owner opens Studio in this computer's own browser, which makes the session local.
async function signInLocally(page: Page) {
  await page.goto(host.address + '/api/open?token=' + host.issueLink(true))
  await expect(page.locator('h1')).toHaveText('Overview')
}

async function openSettings(page: Page) {
  await page.goto(host.address + '/#page=Settings')
  await expect(page.locator('h1')).toHaveText('Settings')
  await expect(page.getByRole('heading', { name: 'Devices', exact: true })).toBeVisible()
}

async function useScheme(page: Page, scheme: 'Dark' | 'Light') {
  const value = JSON.stringify({ scheme, solid: null, reduceMotion: false })
  await page.evaluate((saved) => localStorage.setItem('nativ-studio.live.appearance.v1', saved), value)
}

// Setup on a computer without a private address: the first use explains it, then the code step.
async function saveAddress(page: Page) {
  await page.getByRole('button', { name: 'Connect a phone' }).click()
  const dialog = page.getByRole('dialog', { name: 'Connect a phone' })
  const port = new URL(host.address).port
  await expect(dialog.getByText('Connect both devices to a private network')).toBeVisible()
  await expect(dialog.locator('code')).toHaveText('sudo tailscale serve --bg ' + port)
  await dialog.getByLabel('Private https address').fill('https://studio.example.com')
  await dialog.getByRole('button', { name: 'Save address' }).click()
  await expect(dialog.getByRole('button', { name: 'Show code' })).toBeVisible()
  return dialog
}

async function pairPhone(browser: Browser, digits: string) {
  const phone = await (await browser.newContext()).newPage()
  await phone.goto(host.address)
  await phone.getByLabel('One-time code').fill(digits)
  await phone.getByRole('button', { name: 'Connect to host' }).click()
  await expect(phone.locator('h1')).toHaveText('Overview')
  return phone
}

test('the owner sets the address, pairs a phone with an owner code, then removes it', async ({
  page,
  browser,
}) => {
  await signInLocally(page)
  await openSettings(page)
  const dialog = await saveAddress(page)
  await dialog.getByRole('button', { name: 'Owner' }).click()
  await dialog.getByRole('button', { name: 'Show code' }).click()
  await expect(dialog.getByRole('img', { name: /QR code for Owner access/ })).toBeVisible()
  await expect(dialog.getByText('Using the installed app? Open it and enter the code.')).toBeVisible()
  const digits = (await dialog.locator('.device-digits').textContent())!.replace(' ', '')
  expect(digits).toMatch(/^\d{8}$/)

  const phone = await pairPhone(browser, digits)
  await expect(page.getByText('Phone connected.')).toBeVisible()
  const row = page.getByRole('button', { name: /^Phone/ })
  await expect(row).toContainText('Owner')
  await row.click()
  const remove = page.getByRole('dialog', { name: 'Remove this phone?' })
  await remove.getByRole('button', { name: 'Remove phone' }).click()
  await expect(page.getByText('Phone removed.')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Phone/ })).toHaveCount(0)
  await phone.reload()
  await expect(phone.getByRole('heading', { name: 'Pair this device' })).toBeVisible()
})

test('a viewer code pairs a phone, and that phone sees no device controls', async ({
  page,
  browser,
}) => {
  await signInLocally(page)
  await openSettings(page)
  const dialog = await saveAddress(page)
  await dialog.getByRole('button', { name: 'Viewer' }).click()
  await expect(dialog.getByText('Can follow the project. Cannot change anything.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Show code' }).click()
  const digits = (await dialog.locator('.device-digits').textContent())!.replace(' ', '')

  const phone = await pairPhone(browser, digits)
  await expect(page.getByRole('button', { name: /^Phone/ })).toContainText('Viewer')

  await phone.goto(host.address + '/#page=Settings')
  await expect(phone.getByText('Devices are managed on the computer that runs nativ.')).toBeVisible()
  await expect(phone.getByRole('button', { name: 'Connect a phone' })).toHaveCount(0)
  await expect(phone.getByRole('button', { name: /^Phone/ })).toHaveCount(0)
})

test('a code ends after two minutes, New code issues another, and closing cancels it', async ({
  page,
}) => {
  await page.clock.install()
  await signInLocally(page)
  await openSettings(page)
  const dialog = await saveAddress(page)
  await dialog.getByRole('button', { name: 'Show code' }).click()
  await expect(dialog.locator('.device-digits')).toBeVisible()

  await page.clock.fastForward(121_000)
  await expect(dialog.getByText('This code has ended.')).toBeVisible()
  await dialog.getByRole('button', { name: 'New code' }).click()
  // The fake clock ran ahead of the host, so move it back before the new code arrives.
  await page.clock.setSystemTime(new Date(Date.now() - 121_000))
  await expect(dialog.getByText('This code has ended.')).toHaveCount(0)
  await expect(dialog.locator('.device-digits')).toBeVisible()
  expect(host.pairing.pending()).not.toBeNull()

  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Connect a phone' })).toHaveCount(0)
  await expect.poll(() => host.pairing.pending()).toBeNull()
})

test('the owner Devices section fits 1440, 1024 and 390 px in both themes', async ({
  page,
}, testInfo) => {
  await signInLocally(page)
  await openSettings(page)
  for (const scheme of ['Dark', 'Light'] as const) {
    await useScheme(page, scheme)
    for (const width of [1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await page.reload()
      await expect(page.getByRole('heading', { name: 'Devices', exact: true })).toBeVisible()
      const section = page.locator('section[aria-labelledby="devices-heading"]')
      await section.screenshot({ path: testInfo.outputPath(`devices-${width}-${scheme}.png`) })
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      )
      expect(overflow, `${width} px ${scheme}`).toBe(false)
    }
  }
})
