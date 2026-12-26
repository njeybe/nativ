import { test, expect, type Page } from '@playwright/test'
import { fixture } from './fixture.ts'

let host: Awaited<ReturnType<typeof fixture>>

test.beforeEach(async () => {
  host = await fixture()
})
test.afterEach(() => host.close())

async function connect(page: Page) {
  await page.goto(host.issueLink(true))
  await expect(page.locator('h1')).toHaveText('Overview')
  await expect(page.locator('.source-menu:visible')).toHaveText('Live')
}

// The refresh reply the host would give, so each state is shown without a real CLI.
async function answerRefresh(page: Page, providers: unknown[]) {
  await page.route('**/api/providers/refresh', (route) =>
    route.fulfill({ json: { ok: true, job: { state: 'done', result: { providers } } } }),
  )
}

const fetchedAt = new Date().toISOString()
const codex = {
  id: 'codex-cli',
  label: 'Codex',
  state: 'connected',
  fetchedAt,
  models: [{ id: 'gpt-5.2', label: 'GPT 5.2', locked: false }],
}
const antigravity = {
  id: 'antigravity-cli',
  label: 'Antigravity CLI',
  state: 'unreachable',
  fetchedAt,
  models: [],
}

test('Providers lists each state with its reason and the count of models only when connected', async ({
  page,
}) => {
  await connect(page)
  await answerRefresh(page, [codex])
  await page.goto(host.address + '/#page=Settings&technical=providers')
  await page.getByRole('button', { name: 'Refresh all' }).click()
  await expect(page.getByRole('heading', { name: 'Codex' })).toBeVisible()
  await expect(page.getByText('Signed in with Codex.')).toBeVisible()
  await expect(page.getByText('1 model · Last checked')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Refresh Codex' })).toBeVisible()
  await expect(page.getByText('1 of 1 providers checked.')).toBeVisible()
})

test('a partial failure names the provider that did not respond and retries only it', async ({
  page,
}) => {
  await connect(page)
  await answerRefresh(page, [codex, antigravity])
  await page.goto(host.address + '/#page=Settings&technical=providers')
  await page.getByRole('button', { name: 'Refresh all' }).click()
  await expect(page.getByText('1 of 2 providers checked. Antigravity CLI didn’t respond.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(1)
  await expect(page.getByText('0 models')).toHaveCount(0)
})

test('a key from the environment says so and offers Details, not a change', async ({ page }) => {
  const envKey = {
    id: 'openai-api',
    label: 'OpenAI API',
    state: 'connected',
    fetchedAt,
    keySource: 'environment',
    models: [],
  }
  await connect(page)
  await answerRefresh(page, [envKey])
  await page.goto(host.address + '/#page=Settings&technical=providers')
  await page.getByRole('button', { name: 'Refresh all' }).click()
  await expect(page.getByText('Key set in this computer’s environment.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Details' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Manage key' })).toHaveCount(0)
})

type Reply = { status?: number; job?: unknown }

// Each refresh gets the reply for its scope: every provider, or the one named in the request.
async function answerRefreshes(page: Page, all: Reply, one: Reply = all) {
  await page.route('**/api/providers/refresh', (route) => {
    const body = route.request().postDataJSON() as { provider?: string }
    const reply = body.provider ? one : all
    if (reply.status) return route.fulfill({ status: reply.status, body: 'Core is down' })
    return route.fulfill({ json: { ok: true, job: reply.job } })
  })
}

async function answerJobs(page: Page, job: unknown) {
  await page.route(/\/api\/jobs\?/, (route) => route.fulfill({ json: { ok: true, job } }))
}

const listDone = { job: { state: 'done', result: { providers: [codex] } } }

async function openProviders(page: Page) {
  await page.goto(host.address + '/#page=Settings&technical=providers')
}

async function openWithCodex(page: Page) {
  await connect(page)
  await answerRefreshes(page, listDone)
  await openProviders(page)
  await expect(page.getByRole('heading', { name: 'Codex' })).toBeVisible()
}

test('a running check of all providers says so and keeps Refresh all off', async ({ page }) => {
  await connect(page)
  await answerRefreshes(page, { job: { state: 'running' } })
  await answerJobs(page, { state: 'running' })
  await openProviders(page)
  await expect(page.getByRole('status').filter({ hasText: 'Checking the providers…' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Refreshing…' })).toBeDisabled()
})

test('a failed check of all providers shows Core’s reason, not the start text', async ({ page }) => {
  await connect(page)
  await answerRefreshes(page, { job: { state: 'failed', message: 'Core could not check the providers.' } })
  await openProviders(page)
  await expect(page.getByRole('alert')).toHaveText('Core could not check the providers.')
  await expect(page.getByText('Check the providers to see what is connected.')).toHaveCount(0)
})

test('a lost check of all providers says to check the latest state, and is not repeated', async ({
  page,
}) => {
  await connect(page)
  await answerRefreshes(page, { status: 503 })
  await page.route(/\/api\/jobs\?/, (route) => route.fulfill({ status: 503, body: 'Core is down' }))
  await openProviders(page)
  await expect(page.locator('.tech-tone[data-tone="wait"]')).toHaveText(
    'Reply lost. Check the latest state before trying again.',
  )
  await expect(page.getByText('Check the providers to see what is connected.')).toHaveCount(0)
})

test('an unknown check of all providers keeps the last known list on screen', async ({ page }) => {
  await openWithCodex(page)
  await answerRefreshes(page, { job: { state: 'unknown' } })
  await page.getByRole('button', { name: 'Refresh all' }).click()
  await expect(page.locator('.tech-tone[data-tone="wait"]')).toHaveText(
    'Studio could not confirm the result. Check the latest state before trying again.',
  )
  await expect(page.getByRole('heading', { name: 'Codex' })).toBeVisible()
})

test('a running check of one provider says so in its row', async ({ page }) => {
  await openWithCodex(page)
  await answerRefreshes(page, listDone, { job: { state: 'running' } })
  await answerJobs(page, { state: 'running' })
  await page.getByRole('button', { name: 'Refresh Codex' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Refreshing…' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Refresh Codex' })).toBeDisabled()
})

test('a failed check of one provider shows Core’s reason in its row', async ({ page }) => {
  await openWithCodex(page)
  await answerRefreshes(page, listDone, { job: { state: 'failed', message: 'Codex did not answer.' } })
  await page.getByRole('button', { name: 'Refresh Codex' }).click()
  await expect(page.getByRole('alert')).toHaveText('Codex did not answer.')
})

test('a lost check of one provider says to check the latest state, in its row', async ({ page }) => {
  await openWithCodex(page)
  await answerRefreshes(page, listDone, { status: 503 })
  await page.route(/\/api\/jobs\?/, (route) => route.fulfill({ status: 503, body: 'Core is down' }))
  await page.getByRole('button', { name: 'Refresh Codex' }).click()
  await expect(page.locator('.provider-row .tech-tone[data-tone="wait"]')).toHaveText(
    'Reply lost. Check the latest state before trying again.',
  )
  await expect(page.getByRole('heading', { name: 'Codex' })).toBeVisible()
})

test('an unknown check of one provider says Studio could not confirm it, in its row', async ({
  page,
}) => {
  await openWithCodex(page)
  await answerRefreshes(page, listDone, { job: { state: 'unknown' } })
  await page.getByRole('button', { name: 'Refresh Codex' }).click()
  await expect(page.locator('.provider-row .tech-tone[data-tone="wait"]')).toHaveText(
    'Studio could not confirm the result. Check the latest state before trying again.',
  )
  await expect(page.getByRole('heading', { name: 'Codex' })).toBeVisible()
})
