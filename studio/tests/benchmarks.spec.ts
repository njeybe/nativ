import { test, expect, type Page } from '@playwright/test'
import { fixture } from './fixture.ts'

let host: Awaited<ReturnType<typeof fixture>>

test.beforeEach(async () => {
  host = await fixture()
})
test.afterEach(() => host.close())

async function openBenchmarks(page: Page, owner = true) {
  await page.goto(host.issueLink(owner))
  await expect(page.locator('h1')).toHaveText('Overview')
  await page.goto(host.address + '/#page=Settings&technical=benchmarks')
  await expect(page.locator('#technical-tool-title')).toHaveText('Benchmarks')
}

test('first tries and the latest report are shown as two separate panels', async ({ page }) => {
  await openBenchmarks(page)
  await expect(page.getByRole('heading', { name: 'Tasks that passed on the first try' })).toBeVisible()
  await expect(page.locator('.benchmarks-label')).toHaveText('Private project access')
  await expect(page.locator('.benchmarks-latest')).toContainText('Latest benchmark')
  await expect(page.locator('.benchmarks-rows').first()).toContainText('4 of 5 · 80%')
})

test('Run benchmark asks first, Cancel starts nothing, and a confirmed run posts once', async ({
  page,
}) => {
  let posts = 0
  await page.route('**/api/benchmarks/run', (route) => {
    posts++
    return route.continue()
  })
  await openBenchmarks(page)
  await page.getByRole('button', { name: 'Run benchmark' }).click()
  const dialog = page.getByRole('dialog', { name: 'Run a benchmark?' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button').first()).toHaveText('Cancel')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)
  expect(posts).toBe(0)

  await page.getByRole('button', { name: 'Run benchmark' }).click()
  await page.getByRole('dialog', { name: 'Run a benchmark?' }).getByRole('button', { name: 'Run benchmark' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'New benchmark report ready.' })).toBeVisible()
  expect(posts).toBe(1)
})

test('a failed run names the failure and keeps the last report', async ({ page }) => {
  host.state.movedRefuse['benchmarks/run'] = { status: 500, code: 'BENCHMARK_FAILED', message: 'x' }
  await openBenchmarks(page)
  await page.getByRole('button', { name: 'Run benchmark' }).click()
  await page.getByRole('dialog', { name: 'Run a benchmark?' }).getByRole('button', { name: 'Run benchmark' }).click()
  await expect(page.getByRole('alert')).toHaveText('The benchmark run failed. Check the terminal.')
  await expect(page.locator('.benchmarks-rows').first()).toContainText('4 of 5 · 80%')
})

test('a viewer sees the read-only notice and no run button', async ({ page }) => {
  await openBenchmarks(page, false)
  await expect(page.getByText('Read-only. To see benchmarks, run nativ studio in a terminal.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Run benchmark' })).toHaveCount(0)
})
