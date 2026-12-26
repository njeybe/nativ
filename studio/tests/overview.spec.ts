import { test, expect, type Page } from '@playwright/test'
import { fixture } from './fixture.ts'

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

function row(page: Page, kind: string) {
  return page.locator('.business-row').filter({ has: page.locator('.business-kind', { hasText: kind }) })
}

const weekReport = {
  ok: true,
  report: {
    title: 'This week',
    from: '2026-12-21',
    to: '2026-12-26',
    results: [
      { taskId: 'task-86', text: 'The changelog is written.', completedAt: '2026-12-25T09:00:00Z' },
    ],
    quality: {
      finished: 1,
      checked: 1,
      passed: 1,
      failed: 0,
      unchecked: 0,
      problems: { high: 0, medium: 0, low: 0 },
    },
    cost: { usd: 18.4, pricedRecords: 9, unpricedRecords: 0 },
    openRisks: [],
    missing: [],
  },
}

test('Overview answers what is finished, in progress, at risk, waiting and what it cost', async ({
  page,
}) => {
  host.state.outcomes['task-89'] = { problem: 'The storage owner has not replied.' }
  await connect(page, true)
  await expect(row(page, 'Needs you')).toBeVisible()
  await expect(row(page, 'Finished')).toContainText('The changelog is written.')
  await expect(row(page, 'In progress')).toContainText('No finish date yet.')
  await expect(row(page, 'At risk')).toContainText('The storage owner has not replied.')
  await expect(row(page, 'Cost')).toContainText('$1.50 estimated this week')
  await expect(page.locator('.business-row')).toHaveCount(5)
})

test('the calendar week is asked in the browser zone', async ({ page }) => {
  await connect(page, true)
  await expect(row(page, 'Cost')).toContainText('estimated this week')
  const query = host.state.reportQueries.at(-1) ?? ''
  expect(query).toContain('period=this-week')
  expect(query).toContain('timeZone=')
})

test('a missing price says there is no estimate', async ({ page }) => {
  await page.route('**/api/report?**', (route) =>
    route.fulfill({
      json: {
        ...weekReport,
        report: { ...weekReport.report, cost: { usd: null, pricedRecords: 0, unpricedRecords: 2 } },
      },
    }),
  )
  await connect(page)
  await expect(row(page, 'Cost')).toContainText('No cost estimate is available.')
  await expect(row(page, 'Cost')).toContainText('Some AI use has no price yet.')
})

test('a read-only view says the cost is not available here', async ({ page }) => {
  await page.route('**/api/report?**', (route) =>
    route.fulfill({ status: 403, json: { error: 'Not allowed here.' } }),
  )
  await connect(page)
  await expect(row(page, 'Cost')).toContainText('The cost is not available here.')
  await expect(row(page, 'Cost').getByRole('button', { name: 'Try again' })).toHaveCount(0)
})

test('a failed cost read can be retried', async ({ page }) => {
  let reads = 0
  await page.route('**/api/report?**', (route) => {
    reads += 1
    if (reads === 1) return route.fulfill({ status: 500, json: { error: 'Failed.' } })
    return route.fulfill({ json: weekReport })
  })
  await connect(page)
  await expect(row(page, 'Cost')).toContainText('Couldn’t load the cost.')
  await row(page, 'Cost').getByRole('button', { name: 'Try again' }).click()
  await expect(row(page, 'Cost')).toContainText('$18.40 estimated this week')
  expect(reads).toBe(2)
})

test('a date the team gave shows its finish day', async ({ page }) => {
  host.state.outcomes['task-87'] = { expectedAt: '2027-01-15' }
  await connect(page)
  await expect(row(page, 'In progress')).toContainText(
    'The team expects to finish on Friday, 15 January.',
  )
})

test('a milestone date without a task date says it is for the whole goal', async ({ page }) => {
  host.state.milestoneOutcome = { expectedAt: '2027-01-15' }
  await connect(page)
  await expect(row(page, 'In progress')).toContainText(
    'The whole goal is expected on Friday, 15 January.',
  )
  await expect(row(page, 'In progress')).not.toContainText('The team expects to finish on')
})

test('a milestone without a plain name says so', async ({ page }) => {
  await connect(page)
  await expect(page.locator('.business-head')).toContainText('The milestone name is not written yet.')
})

test('Latest activity keeps two rows and View all opens Activity', async ({ page }) => {
  await connect(page)
  await expect(page.locator('.latest-activity .activity-row')).toHaveCount(2)
  await page.locator('.latest-activity').getByRole('button', { name: 'View all' }).click()
  await expect(page.locator('h1')).toHaveText('Activity')
})

test('a written plain problem is the bold title and no row shows a task id', async ({ page }) => {
  host.state.outcomes['task-89'] = { problem: 'The storage owner has not replied.' }
  await connect(page)
  const rows = page.locator('.latest-activity .activity-row')
  await expect(rows).toHaveCount(2)
  for (const row of await rows.all()) {
    await expect(row.locator('.activity-text b')).toHaveCount(1)
    await expect(row.locator('.activity-text small')).toHaveCount(1)
    await expect(row).not.toContainText(/task-\d+/)
  }
})

test('without written words the second line says the team has not written them', async ({
  page,
}) => {
  await connect(page)
  const rows = page.locator('.latest-activity .activity-row')
  await expect(rows).toHaveCount(2)
  for (const row of await rows.all()) {
    await expect(row.locator('.activity-text small')).toHaveText(
      'The team has not written this in plain words yet.',
    )
    await expect(row).not.toContainText(/task-\d+/)
  }
})

test('the Weekly report link and the Cost row open the report on Activity', async ({ page }) => {
  await connect(page, true)
  await page.getByRole('button', { name: 'Weekly report' }).click()
  await expect(page.locator('h1')).toHaveText('Activity')
  await expect(page).toHaveURL(/activity=reports/)
  await page.goBack()
  await expect(page.locator('h1')).toHaveText('Overview')
  await row(page, 'Cost').click()
  await expect(page.locator('h1')).toHaveText('Activity')
  await expect(page).toHaveURL(/activity=reports/)
})

test('the Needs you button opens decisions from the keyboard', async ({ page }) => {
  await connect(page, true)
  const button = page.locator('.needs-you')
  await button.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('region', { name: 'Needs you' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('region', { name: 'Needs you' })).toHaveCount(0)
  await expect(button).toBeVisible()
})

test('Escape returns the focus to the Needs you button', async ({ page }) => {
  await connect(page, true)
  await page.locator('.needs-you').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('region', { name: 'Needs you' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('region', { name: 'Needs you' })).toHaveCount(0)
  await expect(page.locator('.needs-you')).toBeFocused()
})

test('the Overview link returns the focus to the Needs you row', async ({ page }) => {
  await connect(page, true)
  await row(page, 'Needs you').click()
  const requests = page.getByRole('region', { name: 'Needs you' })
  await expect(requests).toBeVisible()
  await requests.getByRole('button', { name: 'Overview', exact: true }).click()
  await expect(requests).toHaveCount(0)
  await expect(row(page, 'Needs you')).toBeFocused()
})

test('the Overview panel fits a 390 px phone without overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await connect(page)
  const fits = await page.locator('.business-panel').evaluate((el) => el.scrollWidth <= el.clientWidth)
  expect(fits).toBe(true)
  const tap = await page
    .locator('.business-row')
    .first()
    .evaluate((el) => el.getBoundingClientRect().height)
  expect(tap).toBeGreaterThanOrEqual(44)
})
