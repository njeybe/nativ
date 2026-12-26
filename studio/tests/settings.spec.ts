import { test, expect, type Page } from '@playwright/test'
import { fixture } from './fixture.ts'

let host: Awaited<ReturnType<typeof fixture>>

test.beforeEach(async () => {
  host = await fixture()
})
test.afterEach(() => host.close())

async function connect(page: Page, owner = true) {
  await page.goto(host.issueLink(owner))
  await expect(page.locator('h1')).toHaveText('Overview')
  await expect(page.locator('.source-menu:visible')).toHaveText(owner ? 'Live' : 'Read-only')
}

function gear(page: Page) {
  return page.locator('.settings-entry:visible')
}

function appearance(page: Page) {
  return page.getByRole('region', { name: 'Appearance' })
}

function dispatchSwipe(page: Page, from: number, to: number) {
  return page.evaluate(
    ([start, end]) => {
      const target = document.querySelector('main') as HTMLElement
      const touch = (type: string, x: number) =>
        target.dispatchEvent(
          new TouchEvent(type, {
            bubbles: true,
            touches:
              type === 'touchend' ? [] : [new Touch({ identifier: 1, target, clientX: x, clientY: 300 })],
            changedTouches: [new Touch({ identifier: 1, target, clientX: x, clientY: 300 })],
          }),
        )
      touch('touchstart', start)
      touch('touchend', end)
    },
    [from, to],
  )
}

test('Settings follows the device scheme after System is chosen and keeps it after a reload', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await connect(page)
  await gear(page).click()
  await expect(page.locator('h1')).toHaveText('Settings')
  await appearance(page).getByRole('radio', { name: 'System' }).check()
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('.studio')).toHaveCSS('color-scheme', 'light')
  await page.reload()
  await expect(page.locator('h1')).toHaveText('Settings')
  await expect(page.locator('.studio')).toHaveCSS('color-scheme', 'light')
  await expect(appearance(page).getByRole('radio', { name: 'System' })).toBeChecked()
})

test('Settings explains unavailable storage and turns off reduce motion', async ({ page }) => {
  await connect(page)
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('Storage unavailable', 'QuotaExceededError')
    }
  })
  await gear(page).click()
  await expect(appearance(page).getByRole('switch', { name: 'Reduce motion' })).toBeDisabled()
  await appearance(page).getByRole('radio', { name: 'Light' }).check()
  await expect(page.getByRole('alert')).toContainText('Changes last until reload')
  await expect(page.locator('.studio')).toHaveCSS('color-scheme', 'light')
})

test('device reduced motion and more contrast apply while Studio is open', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce', contrast: 'more' })
  await connect(page)
  await expect(page.locator('.studio')).toHaveClass(/reduce-motion/)
  await expect(page.locator('aside')).toHaveCSS('backdrop-filter', 'none')
  await page.emulateMedia({ reducedMotion: 'no-preference', contrast: 'no-preference' })
  await expect(page.locator('.studio')).not.toHaveClass(/reduce-motion/)
  await expect(page.locator('aside')).toHaveCSS('backdrop-filter', /blur/)
})

test('Escape returns focus to the gear that opened Settings on every width', async ({ page }) => {
  for (const width of [1280, 820, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await connect(page)
    await gear(page).press('Enter')
    await expect(page.locator('h1')).toHaveText('Settings')
    await page.keyboard.press('Escape')
    await expect(page.locator('h1')).toHaveText('Overview')
    await expect(gear(page)).toBeFocused()
  }
})

test('on a phone the dock follows a drag and a swipe moves to the previous screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await connect(page)
  const dock = await page.locator('nav').boundingBox()
  await page.mouse.move(dock!.x + 25, dock!.y + 30)
  await page.mouse.down()
  await page.mouse.move(dock!.x + dock!.width - 20, dock!.y + 30, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('h1')).toHaveText('Models')
  await dispatchSwipe(page, 40, 240)
  await expect(page.locator('h1')).toHaveText('Activity')
})

test('a refused model save keeps the editor and the original assignment', async ({ page }) => {
  await connect(page, true)
  await page.getByRole('navigation').getByRole('button', { name: 'Models' }).click()
  await page
    .locator('.models')
    .getByRole('button', { name: /Developer/ })
    .click()
  await expect(page.getByRole('dialog')).toContainText('Also affects Backend')
  await page.route('**/api/model', (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ ok: false, error: 'Core refused the change.' }),
    }),
  )
  const models = page.getByLabel('Provider and model')
  await models.selectOption({ label: 'claude-cli · sonnet' })
  await page.getByRole('button', { name: 'Save for future runs' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Core refused the change.' })).toBeVisible()
  await expect(models.locator('option:checked')).toHaveText('claude-cli · sonnet')
  expect(host.state.writes).toBe(0)
  expect(host.state.current.model).toBe('gpt-5.2')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('a model dialog returns focus to its role when Escape closes it', async ({ page }) => {
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await connect(page, true)
    await page.getByRole('navigation').getByRole('button', { name: 'Models' }).click()
    const role = page.locator('.models').getByRole('button', { name: /Developer/ })
    await role.press('Enter')
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(role).toBeFocused()
  }
})
