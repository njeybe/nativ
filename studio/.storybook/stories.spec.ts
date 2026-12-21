import { expect, test, type Page } from '@playwright/test'
import { preview, type PreviewServer } from 'vite'

let server: PreviewServer
let origin: string

test.beforeAll(async () => {
  server = await preview({
    configFile: false,
    build: { outDir: 'storybook-static' },
    preview: { host: '127.0.0.1', port: 0 },
    logLevel: 'silent',
  })
  origin = server.resolvedUrls!.local[0]
})

test.afterAll(async () => {
  await server?.close()
})

async function open(page: Page, id: string, globals = '') {
  await page.goto(origin + 'iframe.html?viewMode=story&id=' + id + '&globals=' + globals)
  await expect(page.locator('.examples').first(), id).toBeVisible()
}

test('all stories render in isolation without registering a service worker', async ({
  page,
  request,
}) => {
  const index = await (await request.get(origin + 'index.json')).json()
  const stories = Object.keys(index.entries)
  expect(stories.length).toBeGreaterThan(0)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  for (const id of stories) {
    await open(page, id)
    await expect(page.locator('.examples > *').first(), id).toBeVisible()
    expect(await page.evaluate(() => navigator.serviceWorker.controller), id).toBeNull()
  }
  expect(
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length),
  ).toBe(0)
  expect(errors).toEqual([])
})

test('help and validation are attached to the correct native controls', async ({ page }) => {
  await open(page, 'controls-form-fields--validation-errors')
  const input = page.getByRole('textbox', { name: 'Task number' })
  const select = page.getByRole('combobox', { name: 'Model' })
  await expect(input).toHaveAccessibleDescription(
    'Use the digits after the number sign. Enter a task number using digits only.',
  )
  await expect(select).toHaveAccessibleDescription('Choose a model for the next run.')
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  await expect(select).toHaveAttribute('aria-invalid', 'true')
  await input.fill('87')
  await select.selectOption('GPT-5.2')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(input).toHaveAccessibleDescription('Use the digits after the number sign.')
  await expect(select).not.toHaveAttribute('aria-invalid')
  await open(page, 'controls-form-fields--read-only-and-disabled')
  await expect(page.getByRole('textbox')).not.toBeEditable()
  await expect(page.getByRole('combobox')).toBeDisabled()
  await expect(page.getByRole('switch')).toBeDisabled()
})

test('keyboard focus, hover and busy buttons', async ({ page }) => {
  await open(page, 'controls-buttons--hover-and-keyboard-focus')
  const save = page.getByRole('button', { name: 'Save for future runs' })
  await page.keyboard.press('Tab')
  await expect(save).toBeFocused()
  await expect(save).toHaveCSS('outline-style', 'solid')
  const color = await save.evaluate((el) => getComputedStyle(el).backgroundColor)
  await save.hover()
  await expect(save).not.toHaveCSS('background-color', color)
  await open(page, 'controls-buttons--loading')
  const loading = page.getByRole('button', { name: 'Saving choice' })
  await expect(loading).toBeDisabled()
  await expect(loading).toHaveAttribute('aria-busy', 'true')
})

test('the preview can switch theme and material independently of Studio', async ({ page }) => {
  const id = 'foundations-surfaces--card-and-glass-container'
  await open(page, id)
  const glass = page.locator('.example-bar')
  await expect(glass).not.toHaveCSS('backdrop-filter', 'none')
  await open(page, id, 'theme:light;material:solid')
  await expect(glass).toHaveCSS('backdrop-filter', 'none')
  await expect(page.locator('.card')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
})

test('the dialog and sheet return focus to the opener', async ({ page }) => {
  for (const type of ['preferences-dialog', 'mobile-sheet']) {
    await page.setViewportSize({ width: type === 'mobile-sheet' ? 390 : 1200, height: 844 })
    await open(page, 'overlays-focus-and-dismissal--' + type)
    const trigger = page.getByRole('button', { name: /^Open/ })
    await trigger.press('Enter')
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
  }
})

test('the switch label, keyboard and notices work in the catalog', async ({ page }) => {
  await open(page, 'controls-form-fields--switches')
  const inherit = page.getByRole('switch', { name: 'Use Worker default' })
  await expect(inherit).toHaveAccessibleDescription('GPT-5.2 · High effort')
  await inherit.press('Space')
  await expect(page.getByRole('combobox')).toBeDisabled()
  await expect(page.getByRole('combobox')).toHaveValue('GPT-5.2')
  const label = await page.getByText('Use Worker default', { exact: true }).boundingBox()
  await page.mouse.click(label!.x + 10, label!.y + 10)
  await expect(page.getByRole('combobox')).toBeEnabled()
  await open(page, 'feedback-states--notices')
  await page.getByRole('button', { name: 'Dismiss' }).click()
  await expect(page.getByRole('status')).toHaveText('Offline. Model changes are paused.')
  await expect(page.getByRole('alert')).toContainText('Could not save')
})
