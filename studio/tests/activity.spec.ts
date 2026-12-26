import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test, expect, type Page } from '@playwright/test'
import { fixture } from './fixture.ts'

const shots = fileURLToPath(new URL('../test-results/activity/', import.meta.url))
mkdirSync(shots, { recursive: true })

let host: Awaited<ReturnType<typeof fixture>>

test.beforeEach(async () => {
  host = await fixture()
})
test.afterEach(() => host.close())

async function connect(page: Page, owner = false) {
  await page.goto(host.issueLink(owner))
  await expect(page.locator('h1')).toHaveText('Overview')
  await expect(page.locator('.source-menu:visible')).toHaveText(owner ? 'Live' : 'Read-only')
}

function nav(page: Page, name: string) {
  return page.getByRole('navigation').getByRole('button', { name })
}

test('Activity opens on Updates with plain words and no internal ids', async ({ page }) => {
  await connect(page)
  await nav(page, 'Activity').click()
  await expect(page.getByRole('tab', { name: 'Updates' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.activity-card h2').first()).toHaveText('Recent updates')
  await expect(page.locator('.activity-card')).not.toContainText('Actor unknown')
  await expect(page.locator('.activity-card')).not.toContainText('Run history')
})

test('a past decision is undone after confirming, and Cancel returns focus', async ({ page }) => {
  await connect(page, true)
  await nav(page, 'Activity').click()
  await page.getByRole('tab', { name: 'Decisions' }).click()
  await expect(page.locator('.activity-card')).toContainText('A lesson for future work')
  const undo = page.getByRole('button', { name: 'Undo', exact: true })
  await undo.click()
  const dialog = page.getByRole('dialog', { name: 'Undo this decision?' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(undo).toBeFocused()
  await undo.click()
  await dialog.getByRole('button', { name: 'Undo decision' }).click()
  await expect(page.locator('.decision-undo')).toContainText('Undone')
})

async function openDecisions(page: Page) {
  await connect(page, true)
  await nav(page, 'Activity').click()
  await page.getByRole('tab', { name: 'Decisions' }).click()
  await expect(page.locator('.activity-card')).toContainText('A lesson for future work')
}

test('a reset undo says the reply was lost, reads the list again and sends nothing twice', async ({
  page,
}) => {
  await openDecisions(page)
  let undoes = 0
  await page.route('**/api/digest/undo', (route) => {
    undoes += 1
    return route.abort('connectionreset')
  })
  let reads = 0
  await page.route('**/api/digest', (route) => {
    reads += 1
    return route.fallback()
  })
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Undo this decision?' })
  await dialog.getByRole('button', { name: 'Undo decision' }).click()
  await expect(dialog).toContainText('Reply lost. Check the latest state before trying again.')
  await expect(dialog).not.toContainText('could not be undone')
  await expect.poll(() => reads).toBeGreaterThan(0)
  expect(undoes).toBe(1)
})

test('a 504 on undo is not shown as a failed undo', async ({ page }) => {
  await openDecisions(page)
  await page.route('**/api/digest/undo', (route) =>
    route.fulfill({
      status: 504,
      json: { error: 'Studio did not answer in time.', code: 'core-timeout' },
    }),
  )
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Undo this decision?' })
  await dialog.getByRole('button', { name: 'Undo decision' }).click()
  await expect(dialog).toContainText('Reply lost. Check the latest state before trying again.')
  await expect(dialog).not.toContainText('Studio did not answer in time.')
})

test('a refused undo shows the host text', async ({ page }) => {
  await openDecisions(page)
  await page.route('**/api/digest/undo', (route) =>
    route.fulfill({ status: 409, json: { error: 'This decision was already undone.' } }),
  )
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Undo this decision?' })
  await dialog.getByRole('button', { name: 'Undo decision' }).click()
  await expect(dialog).toContainText('This decision was already undone.')
})

test('a lost mark-all-as-seen says the reply was lost', async ({ page }) => {
  await openDecisions(page)
  await page.route('**/api/digest/seen', (route) => route.abort('connectionreset'))
  await page.getByRole('button', { name: 'Mark all as seen' }).click()
  await expect(page.locator('.activity-card')).toContainText(
    'Reply lost. Check the latest state before trying again.',
  )
})

test('the Reports section opens from the page hash and copies only the report text', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await connect(page, true)
  await page.evaluate(() => {
    location.hash = 'page=Activity&activity=reports'
  })
  await expect(page.getByRole('tab', { name: 'Reports' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.report-card h2')).toHaveText('This week')
  await expect(page.locator('.report-card')).toContainText('The changelog is written.')
  await page.getByRole('button', { name: 'Copy report' }).click()
  await expect(page.getByRole('status')).toHaveText('Report copied. Nothing was sent.')
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  expect(copied).toContain('This week')
  expect(copied).toContain('Results')
  expect(copied).toContain('Open risks')
  expect(copied).not.toContain('Technical details')
  await page.locator('.report-card').screenshot({ path: shots + 'report-desktop.png' })
})

test('Copy report falls back to a text box when the clipboard is not allowed', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
  })
  await connect(page, true)
  await nav(page, 'Activity').click()
  await page.getByRole('tab', { name: 'Reports' }).click()
  await page.getByRole('button', { name: 'Copy report' }).click()
  const box = page.getByLabel('Select and copy this text')
  await expect(box).toBeVisible()
  await expect(box).toHaveValue(/Results/)
})

test('the report period is switched with the keyboard', async ({
  page,
}) => {
  await connect(page, true)
  await nav(page, 'Activity').click()
  await page.getByRole('tab', { name: 'Reports' }).click()
  await page.getByRole('button', { name: 'Last week' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Last week' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.report-card')).toBeVisible()
})

test('a read-only viewer sees how to view reports in Reports', async ({ page }) => {
  await connect(page)
  await nav(page, 'Activity').click()
  await page.getByRole('tab', { name: 'Reports' }).click()
  await expect(
    page.getByText('Read-only. To view reports, run nativ studio in a terminal.'),
  ).toBeVisible()
})

test('the Activity search sits at the right of the tabs line at 1440 px', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await connect(page)
  await nav(page, 'Activity').click()
  const tabs = await page.getByRole('tablist', { name: 'Activity sections' }).boundingBox()
  const search = await page.getByRole('searchbox').boundingBox()
  if (!tabs || !search) throw new Error('Activity tabs or search are not laid out')
  expect(search.x).toBeGreaterThanOrEqual(tabs.x + tabs.width)
  expect(search.y < tabs.y + tabs.height && tabs.y < search.y + search.height).toBe(true)
})

test('the Activity search opens as a field under the tabs at 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await connect(page, true)
  await nav(page, 'Activity').click()
  const tabs = await page.getByRole('tablist', { name: 'Activity sections' }).boundingBox()
  const search = await page.getByRole('searchbox').boundingBox()
  if (!tabs || !search) throw new Error('Activity tabs or search are not laid out')
  expect(search.y).toBeGreaterThanOrEqual(tabs.y + tabs.height)
  expect(search.width).toBeGreaterThan(200)
})

test('the Activity sections fit a 390 px phone without horizontal scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await connect(page, true)
  await nav(page, 'Activity').click()
  for (const name of ['Updates', 'Decisions', 'Reports']) {
    await page.getByRole('tab', { name }).click()
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
  }
})
