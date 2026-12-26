import { test, expect, type Page } from '@playwright/test'
import { fixture } from './fixture.ts'

let host: Awaited<ReturnType<typeof fixture>>

test.beforeEach(async () => {
  host = await fixture()
  host.state.outcomes['task-90'] = { title: 'Developers can link a device' } as { problem?: string }
})
test.afterEach(() => host.close())

async function connect(page: Page) {
  await page.goto(host.issueLink(true))
  await expect(page.locator('h1')).toHaveText('Overview')
}

test('Ctrl K opens Find a page from any screen and a page is found by keyboard', async ({ page }) => {
  await connect(page)
  await page.getByRole('navigation').getByRole('button', { name: 'Activity' }).click()
  await page.keyboard.press('Control+k')
  const finder = page.getByRole('dialog', { name: 'Find a page' })
  await expect(finder).toBeVisible()
  await expect(finder.getByRole('searchbox')).toBeFocused()
  await finder.getByRole('searchbox').fill('models')
  await page.keyboard.press('ArrowDown')
  await expect(finder.locator('[data-result]').first()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(finder).toHaveCount(0)
  await expect(page.locator('h1')).toHaveText('Models')
})

test('Escape closes the finder and gives focus back to the Find a page button', async ({ page }) => {
  await connect(page)
  const trigger = page.locator('.search')
  await trigger.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Find a page' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Find a page' })).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test('the finder finds a task by its plain name or its number', async ({ page }) => {
  await connect(page)
  await page.keyboard.press('Control+k')
  const search = page.getByRole('dialog', { name: 'Find a page' }).getByRole('searchbox')
  await search.fill('#90')
  await expect(page.locator('[data-result]', { hasText: '#90' })).toHaveCount(1)
  await search.fill('Developers can link a device')
  await expect(page.locator('[data-result]')).toHaveCount(1)
})
