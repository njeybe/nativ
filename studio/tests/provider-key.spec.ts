import { test, expect, type Locator, type Page } from '@playwright/test'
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

async function boxOf(locator: Locator) {
  const found = await locator.boundingBox()
  if (!found) throw new Error('No box for ' + locator)
  return found
}

// The buttons sit at least one space unit (16 px) below the field.
async function expectGapBelow(field: Locator, button: Locator) {
  const fieldBox = await boxOf(field)
  const buttonBox = await boxOf(button)
  expect(buttonBox.y - (fieldBox.y + fieldBox.height)).toBeGreaterThanOrEqual(16)
}

// The refresh reply the host would give, so each state is shown without a real provider.
async function answerRefresh(page: Page, providers: unknown[]) {
  await page.route('**/api/providers/refresh', (route) =>
    route.fulfill({ json: { ok: true, job: { state: 'done', result: { providers } } } }),
  )
}

const claudeApi = {
  id: 'claude-api',
  label: 'Claude API',
  state: 'signed-out',
  fetchedAt: new Date().toISOString(),
  models: [],
}

// The code the terminal printed last, read from the host's own terminal lines.
async function terminalCode(host: Awaited<ReturnType<typeof fixture>>) {
  const line = host.state.terminal.at(-1) ?? ''
  return /: (\d{6})/.exec(line)?.[1] ?? ''
}

async function openKeys(page: Page) {
  await page.goto(host.address + '/#page=Settings&technical=providers')
}

// Every place a key could leak: the address, storage, the page text and the console.
async function expectNoLeak(page: Page, key: string, logs: string[]) {
  expect(page.url()).not.toContain(key)
  expect(
    await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage })),
  ).not.toContain(key)
  expect(await page.locator('body').innerText()).not.toContain(key)
  expect(logs.join('\n')).not.toContain(key)
  expect(host.state.terminal.join('\n')).not.toContain(key)
  expect(JSON.stringify(host.state.keyWrites)).not.toContain(key)
}

test('a key is added with the terminal code and never reaches storage, the URL or the page', async ({
  page,
}) => {
  const logs: string[] = []
  page.on('console', (message) => logs.push(message.text()))
  await connect(page)
  await answerRefresh(page, [claudeApi])
  await openKeys(page)
  await page.getByRole('button', { name: 'Add key' }).click()
  const field = page.getByLabel('API key')
  await expect(field).toBeFocused()
  await expect(field).toHaveAttribute('type', 'password')
  await expect(field).toHaveAttribute('autocomplete', 'off')
  const key = 'sk-made-up-' + Date.now()
  await field.fill(key)
  await page.getByRole('button', { name: 'Save key' }).click()
  await expect.poll(() => terminalCode(host)).toMatch(/^\d{6}$/)
  await expect(field).toHaveValue('')
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await terminalCode(host))
  await page.getByRole('button', { name: 'Check code' }).click()
  await expect(page.getByText('Key accepted and saved.')).toBeVisible()
  await expectNoLeak(page, key, logs)
})

test('a wrong code is refused and the key has to be typed again', async ({ page }) => {
  const logs: string[] = []
  page.on('console', (message) => logs.push(message.text()))
  await connect(page)
  await answerRefresh(page, [claudeApi])
  await openKeys(page)
  await page.getByRole('button', { name: 'Add key' }).click()
  const key = 'sk-made-up-wrong-' + Date.now()
  await page.getByLabel('API key').fill(key)
  await page.getByRole('button', { name: 'Save key' }).click()
  await expect.poll(() => terminalCode(host)).toMatch(/^\d{6}$/)
  const code = await terminalCode(host)
  await page
    .getByRole('textbox', { name: 'Code', exact: true })
    .fill(code === '000000' ? '111111' : '000000')
  await page.getByRole('button', { name: 'Check code' }).click()
  await expect(page.getByText('That code is not right. Check the terminal for the code.')).toBeVisible()
  await expectNoLeak(page, key, logs)
})

test('the key field and the buttons do not touch at both widths', async ({ page }) => {
  await connect(page)
  await answerRefresh(page, [claudeApi])
  await openKeys(page)
  await page.getByRole('button', { name: 'Add key' }).click()
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(page.getByLabel('API key')).toHaveCSS('height', '48px')
    await expectGapBelow(page.getByLabel('API key'), page.getByRole('button', { name: 'Save key' }))
  }
  await page.getByLabel('API key').fill('sk-made-up-layout-' + Date.now())
  await page.getByRole('button', { name: 'Save key' }).click()
  await expect(page.getByRole('textbox', { name: 'Code', exact: true })).toBeVisible()
  await expectGapBelow(
    page.getByRole('textbox', { name: 'Code', exact: true }),
    page.getByRole('button', { name: 'Check code' }),
  )
})

test('a saved key is removed after a confirmation and a terminal code', async ({ page }) => {
  await connect(page)
  await answerRefresh(page, [{ ...claudeApi, state: 'connected' }])
  await openKeys(page)
  await page.getByRole('button', { name: 'Manage key' }).click()
  await page.getByRole('button', { name: 'Remove key' }).click()
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.getByRole('button', { name: 'Remove key' }).click()
  await expect.poll(() => terminalCode(host)).toMatch(/^\d{6}$/)
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await terminalCode(host))
  await page.getByRole('button', { name: 'Check code' }).click()
  await expect(page.getByText('Key removed.')).toBeVisible()
})

test('Details for a key from the environment shows the text and no form', async ({ page }) => {
  await connect(page)
  await answerRefresh(page, [{ ...claudeApi, state: 'connected', keySource: 'environment' }])
  await openKeys(page)
  await page.getByRole('button', { name: 'Details' }).click()
  await expect(
    page.getByText('This key is set in your computer’s environment. You can only change it there.'),
  ).toBeVisible()
  await expect(page.getByLabel('API key')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Remove key' })).toHaveCount(0)
})
