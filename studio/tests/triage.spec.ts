import { test, expect, type Page } from '@playwright/test'
import { fixture } from './fixture.ts'

let host: Awaited<ReturnType<typeof fixture>>

test.beforeEach(async () => {
  host = await fixture()
})
test.afterEach(() => host.close())

async function openTriage(page: Page, owner = true) {
  await page.goto(host.issueLink(owner))
  await expect(page.locator('h1')).toHaveText('Overview')
  await page.goto(host.address + '/#page=Settings&technical=triage')
  await expect(page.locator('#technical-tool-title')).toHaveText('Triage')
}

test('the saved triage settings are read and can be saved for the project', async ({ page }) => {
  await openTriage(page)
  const automatic = page.getByRole('switch', { name: 'Automatic triage' })
  await expect(automatic).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByText('Resolved automatically')).toBeVisible()
  await automatic.click()
  await page.getByRole('button', { name: 'Save changes' }).click()
  const dialog = page.getByRole('dialog', { name: 'Save triage settings?' })
  await expect(dialog.getByRole('button').first()).toHaveText('Cancel')
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'saved for this project' })).toBeVisible()
})

test('waiting problems run as jobs and each result says where it went', async ({ page }) => {
  await openTriage(page)
  await expect(page.getByText('1 problem waits.')).toBeVisible()
  await page.getByRole('button', { name: 'Run triage' }).click()
  await expect(page.getByText('Settled by itself')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Run triage' })).toBeDisabled()
})

test('a problem that already needs the person is listed and not run', async ({ page }) => {
  host.state.escalations.push({
    id: 'esc-2',
    taskId: 'task-89',
    type: 'schema_flaw',
    classification: 'REQUIRE_HUMAN_DECISION',
    status: 'pending_review',
    timestamp: new Date().toISOString(),
    summary: 'Owner must choose the discount rule.',
    seen: 'esc-stamp-2',
  })
  await openTriage(page)
  await expect(page.getByText('2 problems wait.')).toBeVisible()
  await expect(page.getByText('Owner must choose the discount rule.')).toBeVisible()
  await expect(page.getByText('Already needs you. Not run again.')).toBeVisible()
  await page.getByRole('button', { name: 'Run triage' }).click()
  await expect(page.getByText('Settled by itself')).toBeVisible()
  await expect(page.getByText('Waiting to run')).toHaveCount(0)
})

test('a viewer sees the read-only notice and no settings', async ({ page }) => {
  await openTriage(page, false)
  await expect(page.getByText('Read-only. To see triage, run nativ studio in a terminal.')).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Automatic triage' })).toHaveCount(0)
})

// Each run of a waiting problem gets this reply; the posts show whether a run was repeated.
async function answerEvaluate(page: Page, reply: { status?: number; job?: unknown }) {
  const posted: unknown[] = []
  await page.route('**/api/triage/evaluate', (route) => {
    posted.push(route.request().postDataJSON())
    if (reply.status) return route.fulfill({ status: reply.status, body: 'Core is down' })
    return route.fulfill({ json: { ok: true, job: reply.job } })
  })
  return posted
}

test('a running problem says Running and keeps Run triage off', async ({ page }) => {
  await answerEvaluate(page, { job: { state: 'running' } })
  await page.route(/\/api\/jobs\?/, (route) => route.fulfill({ json: { ok: true, job: { state: 'running' } } }))
  await openTriage(page)
  await page.getByRole('button', { name: 'Run triage' }).click()
  await expect(page.getByText('Running', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Run triage' })).toBeDisabled()
})

test('a failed problem shows Core’s reason in its row', async ({ page }) => {
  await openTriage(page)
  await page.route('**/api/triage/evaluate', (route) =>
    route.fulfill({ status: 409, json: { ok: false, error: 'This problem was already settled.' } }),
  )
  await page.getByRole('button', { name: 'Run triage' }).click()
  await expect(page.getByText('This problem was already settled.')).toBeVisible()
})

test('a lost run says to check the latest state, in the attention color, and is not repeated', async ({
  page,
}) => {
  const posted = await answerEvaluate(page, { status: 503 })
  await page.route(/\/api\/jobs\?/, (route) => route.fulfill({ status: 503, body: 'Core is down' }))
  await openTriage(page)
  await page.getByRole('button', { name: 'Run triage' }).click()
  await expect(page.locator('.triage-row .tech-tone[data-tone="wait"]')).toHaveText(
    'Reply lost. Check the latest state before trying again.',
  )
  await expect(page.getByRole('button', { name: 'Run triage' })).toBeDisabled()
  expect(posted).toHaveLength(1)
})

test('an unknown run says Studio could not confirm it, in the attention color, and is not repeated', async ({
  page,
}) => {
  const posted = await answerEvaluate(page, { job: { state: 'unknown' } })
  await openTriage(page)
  await page.getByRole('button', { name: 'Run triage' }).click()
  await expect(page.locator('.triage-row .tech-tone[data-tone="wait"]')).toHaveText(
    'Studio could not confirm the result. Check the latest state before trying again.',
  )
  await expect(page.getByText('1 problem waits.')).toBeVisible()
  expect(posted).toHaveLength(1)
})
