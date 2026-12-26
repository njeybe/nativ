import { test, expect, type Page } from '@playwright/test'
import { fixture } from './fixture.ts'

let host: Awaited<ReturnType<typeof fixture>>

test.beforeEach(async () => {
  host = await fixture()
})
test.afterEach(() => host.close())

const counts = (inputTokens: number, outputTokens: number, estimateUsd: number | null) => ({
  inputTokens,
  outputTokens,
  estimateUsd,
  unpricedRecords: estimateUsd === null ? 1 : 0,
  records: 1,
})

const breakdown = {
  period: 'this-week',
  from: '2026-12-21',
  to: '2026-12-26',
  total: { ...counts(90000, 26680, 1.35), unpricedRecords: 1, records: 4 },
  days: [
    { day: '2026-12-22', ...counts(12000, 2280, 0.12) },
    { day: '2026-12-24', ...counts(20000, 500, null) },
    { day: '2026-12-26', ...counts(58000, 23900, 1.23) },
  ],
  models: [{ model: 'claude-haiku-5-5', ...counts(90000, 26680, 1.35) }],
  roles: [
    { role: 'nativ:worker', ...counts(60000, 20000, 0.9) },
    { role: 'verifier', ...counts(30000, 6680, 0.45) },
  ],
}

async function openUsage(page: Page, reply: unknown, owner = true) {
  await page.route('**/api/usage/breakdown**', (route) =>
    route.fulfill({ json: { ok: true, breakdown: reply } }),
  )
  await page.goto(host.issueLink(owner))
  await expect(page.locator('h1')).toHaveText('Overview')
  await page.goto(host.address + '/#page=Settings&technical=usage')
  await expect(page.locator('#technical-tool-title')).toHaveText('Usage')
}

test('the day view adds up to the project total and shows a dash for a missing price', async ({
  page,
}) => {
  await openUsage(page, breakdown)
  await expect(page.getByRole('heading', { name: 'Project total' })).toBeVisible()
  await expect(page.locator('.usage-figure').first()).toHaveText('116,680')
  await expect(page.locator('.usage-figure').nth(1)).toHaveText('$1.35')
  const dec24 = page.locator('.usage-row', { hasText: 'Dec 24' })
  await expect(dec24).toContainText('20,500')
  await expect(dec24).toContainText('—')
  await expect(page.getByText('A subscription isn’t billed per token.')).toBeVisible()
})

test('switching to Role keeps the project total and names the job', async ({ page }) => {
  await openUsage(page, breakdown)
  await page.getByRole('button', { name: 'Role' }).click()
  await expect(page.getByRole('button', { name: 'Role' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.usage-row', { hasText: 'Builder' })).toContainText('80,000')
  await expect(page.locator('.usage-row', { hasText: 'Checker' })).toContainText('$0.45')
  await expect(page.locator('.usage-figure').first()).toHaveText('116,680')
})

test('an empty week says no usage is recorded yet', async ({ page }) => {
  const empty = {
    ...breakdown,
    total: { ...counts(0, 0, 0), unpricedRecords: 0, records: 0 },
    days: [],
    models: [],
    roles: [],
  }
  await openUsage(page, empty)
  await expect(page.getByText('No usage recorded yet')).toBeVisible()
})

test('a read-only viewer sees the read-only note and no usage', async ({ page }) => {
  await openUsage(page, breakdown, false)
  await expect(page.getByText('Read-only. To see usage, run nativ studio in a terminal.')).toBeVisible()
  await expect(page.locator('.usage-grid')).toHaveCount(0)
})
