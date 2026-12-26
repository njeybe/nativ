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
