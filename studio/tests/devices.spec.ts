import { test, expect, type Browser, type Locator, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { fixture } from './fixture.ts'

let host: Awaited<ReturnType<typeof fixture>>

test.beforeEach(async () => {
  host = await fixture()
})
test.afterEach(() => host.close())

const devicesSection = '[aria-labelledby="devices-heading"]'
const connectDialog = '[aria-labelledby="connect-heading"]'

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

async function expectNoAxeViolations(page: Page, selector: string) {
  const scan = await new AxeBuilder({ page }).include(selector).analyze()
  expect(scan.violations).toEqual([])
}

// The dialog fades in; a screenshot taken during the fade would differ between runs.
async function settle(locator: Locator) {
  await locator.evaluate(async (element) => {
    await Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished))
  })
}

async function openSetup(page: Page) {
  await page.getByRole('button', { name: 'Connect a phone' }).click()
  const dialog = page.getByRole('dialog', { name: 'Connect a phone' })
  const port = new URL(host.address).port
  await expect(dialog.getByText('Connect both devices to a private network')).toBeVisible()
  await expect(dialog.locator('code')).toHaveText('sudo tailscale serve --bg ' + port)
  return dialog
}

// Setup on a computer without a private address: the first use explains it, then the access step.
async function saveAddress(page: Page) {
  const dialog = await openSetup(page)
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

async function digitsOf(dialog: Locator) {
  return (await dialog.locator('.device-digits').textContent())!.replace(' ', '')
}

test('the owner sets the address, pairs two phones, then removes one', async ({
  page,
  browser,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signInLocally(page)
  await openSettings(page)
  await useScheme(page, 'Dark')
  await page.reload()
  await expect(page.getByText('No phones connected yet.')).toBeVisible()

  const setup = await openSetup(page)
  await expectNoAxeViolations(page, connectDialog)
  await settle(setup)
  await setup.screenshot({ path: testInfo.outputPath('connect-setup-1440-dark.png') })
  await setup.getByLabel('Private https address').fill('https://studio.example.com')
  await setup.getByRole('button', { name: 'Save address' }).click()

  await expect(setup.getByRole('button', { name: 'Show code' })).toBeVisible()
  await expectNoAxeViolations(page, connectDialog)
  await settle(setup)
  await setup.screenshot({ path: testInfo.outputPath('connect-access-1440-dark.png') })
  await setup.getByRole('button', { name: 'Owner' }).click()
  await setup.getByRole('button', { name: 'Show code' }).click()
  await expect(setup.getByRole('img', { name: /QR code for Owner access/ })).toBeVisible()
  await expect(setup.getByText('Using the installed Studio app? Open it and enter the code.')).toBeVisible()
  await expect(setup.getByText('On the phone, turn on the private network first.')).toBeVisible()
  await expectNoAxeViolations(page, connectDialog)
  await settle(setup)
  await setup.screenshot({ path: testInfo.outputPath('connect-code-1440-dark.png') })
  const digits = await digitsOf(setup)
  expect(digits).toMatch(/^\d{8}$/)
  await pairPhone(browser, digits)
  await expect(page.getByText('Phone connected.')).toBeVisible()
  await expect(page.locator('.device-list li').filter({ hasText: 'Phone ·' })).toContainText('Owner')

  await page.getByRole('button', { name: 'Connect a phone' }).click()
  const second = page.getByRole('dialog', { name: 'Connect a phone' })
  await second.getByRole('button', { name: 'Show code' }).click()
  await pairPhone(browser, await digitsOf(second))
  await expect(page.locator('.device-list li').filter({ hasText: 'Phone ·' })).toHaveCount(2)

  await expect(page.getByRole('dialog', { name: 'Connect a phone' })).toHaveCount(0)
  await expectNoAxeViolations(page, devicesSection)
  for (const [name, width, scheme] of [
    ['settings-1440-dark', 1440, 'Dark'],
    ['settings-1440-light', 1440, 'Light'],
    ['settings-390-dark', 390, 'Dark'],
  ] as const) {
    await useScheme(page, scheme)
    await page.setViewportSize({ width, height: 900 })
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Devices', exact: true })).toBeVisible()
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    )
    expect(overflow, name).toBe(false)
    await page.screenshot({ path: testInfo.outputPath(name + '.png'), fullPage: true })
  }

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.reload()
  await page.getByRole('button', { name: /^Remove phone/ }).first().click()
  const remove = page.getByRole('dialog', { name: 'Remove this phone?' })
  await remove.getByRole('button', { name: 'Remove phone' }).click()
  await expect(page.getByText('Phone removed.')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Remove phone/ })).toHaveCount(1)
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
  const digits = await digitsOf(dialog)

  const phone = await pairPhone(browser, digits)
  await expect(page.locator('.device-list li').filter({ hasText: 'Phone ·' })).toContainText('Viewer')

  await phone.goto(host.address + '/#page=Settings')
  await expect(phone.getByText('Devices are managed on the computer that runs nativ.')).toBeVisible()
  await expect(phone.getByRole('button', { name: 'Connect a phone' })).toHaveCount(0)
  await expect(phone.getByRole('button', { name: /^Remove phone/ })).toHaveCount(0)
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

test('the code step fits a phone in dark mode', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 900 })
  await signInLocally(page)
  await openSettings(page)
  await useScheme(page, 'Dark')
  await page.reload()
  const dialog = await saveAddress(page)
  await dialog.getByRole('button', { name: 'Show code' }).click()
  await expect(dialog.locator('.device-digits')).toBeVisible()
  await expectNoAxeViolations(page, connectDialog)
  await settle(dialog)
  await dialog.screenshot({ path: testInfo.outputPath('connect-code-390-dark.png') })
})

test('a saved address on another port is explained, and Connect a phone starts at setup', async ({
  page,
}, testInfo) => {
  const port = Number(new URL(host.address).port)
  const overview = {
    address: {
      origin: 'https://studio.example.com',
      source: 'saved',
      active: false,
      port,
      savedPort: port + 1,
    },
    devices: [],
    pending: null,
  }
  await page.route('**/api/devices', (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    return route.fulfill({ json: overview })
  })
  await signInLocally(page)
  await openSettings(page)
  await expect(page.getByText('Phone access is off.')).toBeVisible()
  await expect(
    page.getByText(`The address points to port ${port + 1}, but this Studio uses port ${port}.`),
  ).toBeVisible()
  await expect(page.locator('code', { hasText: `sudo tailscale serve --bg ${port}` })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Use on this port' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Turn off address' })).toBeVisible()

  const dialog = await openSetup(page)
  await expect(dialog.getByLabel('Private https address')).toHaveValue('https://studio.example.com')
  await expectNoAxeViolations(page, devicesSection)
  await settle(dialog)
  await dialog.screenshot({ path: testInfo.outputPath('connect-setup-saved-1440.png') })
})

test('keyboard only: open, choose Owner, show the code, close, and focus returns', async ({
  page,
}) => {
  await signInLocally(page)
  await openSettings(page)
  const dialog = await saveAddress(page)
  await dialog.getByRole('button', { name: 'Show code' }).focus()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Connect a phone' })).toHaveCount(0)

  const trigger = page.getByRole('button', { name: 'Connect a phone' })
  await trigger.focus()
  await page.keyboard.press('Enter')
  const reopened = page.getByRole('dialog', { name: 'Connect a phone' })
  await reopened.getByRole('button', { name: 'Owner' }).focus()
  await page.keyboard.press('Enter')
  await reopened.getByRole('button', { name: 'Show code' }).focus()
  await page.keyboard.press('Enter')
  await expect(reopened.locator('.device-digits')).toBeVisible()
  await expectNoAxeViolations(page, connectDialog)

  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Connect a phone' })).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test('a scanned link asks for confirmation and clears the code from the address bar', async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext({
    colorScheme: 'dark',
    viewport: { width: 390, height: 844 },
  })
  const phone = await context.newPage()
  const digits = host.issue(false)
  await phone.goto(host.address + '/#pair=' + digits + '&access=viewer')
  await expect(phone.locator('h1')).toHaveText('Connect this phone as a viewer?')
  expect(phone.url()).not.toContain(digits)
  expect(new URL(phone.url()).hash).toBe('')
  await settle(phone.locator('main'))
  await phone.screenshot({ path: testInfo.outputPath('phone-confirm-390-dark.png') })
  await phone.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(phone.locator('h1')).toHaveText('Overview')
})

test('a phone paired before a host restart asks again for a new link, then connects', async ({
  browser,
}, testInfo) => {
  const context = await browser.newContext({
    colorScheme: 'dark',
    viewport: { width: 390, height: 844 },
  })
  const phone = await context.newPage()
  await phone.goto(host.address)
  await phone.getByLabel('One-time code').fill(host.issue(false))
  await phone.getByRole('button', { name: 'Connect to host' }).click()
  await expect(phone.locator('h1')).toHaveText('Overview')

  await host.restartHost()
  const digits = host.issue(false)
  const scanned = await context.newPage()
  await scanned.goto(host.address + '/#pair=' + digits + '&access=viewer')
  await expect(scanned.locator('h1')).toHaveText('Connect this phone as a viewer?')
  await settle(scanned.locator('main'))
  await scanned.screenshot({ path: testInfo.outputPath('phone-confirm-after-restart-390-dark.png') })
  await scanned.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(scanned.locator('h1')).toHaveText('Overview')
})

test('a phone still connected keeps its session when it scans a new link', async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const phone = await context.newPage()
  await phone.goto(host.address)
  await phone.getByLabel('One-time code').fill(host.issue(false))
  await phone.getByRole('button', { name: 'Connect to host' }).click()
  await expect(phone.locator('h1')).toHaveText('Overview')

  const digits = host.issue(false)
  const scanned = await context.newPage()
  await scanned.goto(host.address + '/#pair=' + digits + '&access=viewer')
  await expect(scanned.locator('h1')).toHaveText('Overview')
  await expect(scanned.getByRole('button', { name: 'Connect', exact: true })).toHaveCount(0)
  expect(host.pairing.pending()).not.toBeNull()
})
