import { test, expect, type Page } from '@playwright/test'
import { readdir, readFile } from 'node:fs/promises'
import AxeBuilder from '@axe-core/playwright'
import { preview, type PreviewServer } from 'vite'

let server: PreviewServer
let origin: string
test.beforeAll(async () => {
  server = await preview({ preview: { host: '127.0.0.1', port: 0 }, logLevel: 'silent' })
  origin = server.resolvedUrls!.local[0]
})
test.afterAll(async () => {
  await server?.close()
})

test.beforeEach(async ({ page }) => {
  await page.goto(origin)
  await expect(page.locator('h1')).toHaveText('Overview')
})
test('Overview distinguishes active work, failures and decisions', async ({ page }) => {
  await expect(page.locator('.changes')).toContainText('2 runs started, 1 task completed since 09:25')
  await expect(page.locator('.decisions')).toHaveText('No pending decisions')
  await expect(page.locator('.warning')).toContainText('Stabilize worker tests')
  const frontend = page.getByRole('button', { name: /Frontend.*Sonnet 4\.5.*Show escalation notes/ })
  await frontend.focus()
  await expect(page.getByRole('tooltip')).toContainText('09:37 · Checking long notes')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toContainText('This run')
  await page.keyboard.press('Escape')
  await expect(frontend).toBeFocused()
  await page.locator('.changes').click()
  await expect(page.locator('h1')).toHaveText('Activity')
})

test('Overview tabs work from the keyboard and preserve the queue after inspection', async ({
  page,
}) => {
  await page.getByRole('tab', { name: 'Recent activity' }).press('ArrowRight')
  const queue = page.getByRole('tab', { name: 'Up next 3' })
  await expect(queue).toHaveAttribute('aria-selected', 'true')
  const panel = page.getByRole('tabpanel')
  await expect(panel.getByRole('button')).toHaveCount(3)
  const queued = panel.getByRole('button', { name: /Add dev link CLI/ })
  await queued.click()
  await expect(page.getByRole('dialog')).toContainText('Planned model')
  await page.keyboard.press('Escape')
  await expect(queued).toBeFocused()
  await page.getByRole('button', { name: 'View all queued tasks' }).click()
  await expect(page.getByLabel('Filter tasks')).toHaveValue('Queued')
  await expect(page.locator('.tasks .line')).toHaveCount(3)
})

test('Release filters stay reachable on desktop, tablet and phone', async ({ page }) => {
  for (const [width, height] of [
    [1360, 864],
    [820, 1024],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    const release = page.locator('.release-panel')
    const chart = release.locator(width > 680 ? '.release-chart' : '.release-strip')
    await expect(chart).toBeVisible()
    await expect(chart.locator('.Done')).toHaveCount(9)
    if (width === 390) {
      const dock = await page.locator('aside').boundingBox()
      const panel = await release.boundingBox()
      expect(panel!.y + panel!.height).toBeLessThan(dock!.y)
    }
    await release.getByRole('button', { name: 'Blocked 1' }).click()
    await expect(page.getByLabel('Filter tasks')).toHaveValue('Blocked')
    await expect(page.locator('.tasks .line')).toHaveCount(1)
    await page.getByRole('navigation').getByRole('button', { name: 'Overview' }).click()
  }
})

test('the phone dock and release strip lead directly to history and the queue', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Queued 3' }).click()
  await expect(page.getByLabel('Filter tasks')).toHaveValue('Queued')
  await page.getByRole('navigation').getByRole('button', { name: 'Activity' }).click()
  await expect(page.getByRole('heading', { name: 'Run history' })).toBeVisible()
})

test('desktop flow, search and the model used for the next run', async ({ page }) => {
  await page.locator('.warning').click()
  await expect(page.locator('.history .flex')).toHaveCount(3)
  await page.keyboard.press('Escape')
  await page.locator('.brief').last().click()
  await page.locator('.secondary').click()
  await page.getByRole('switch').click()
  await page.locator('form select').selectOption('Sonnet 4.5')
  await page.getByText('Save for future runs').click()
  await expect(page.locator('dd')).toHaveText(['GPT-5.2', 'Sonnet 4.5'])
  await page.reload()
  await expect(page.locator('h1')).toHaveText('Overview')
  await page.keyboard.press('Control+k')
  await page.locator('#find').fill('#90')
  await expect(page.locator('.line')).toContainText('Sonnet 4.5')
})
test('four states, model locks and zero results', async ({ page }) => {
  for (const mode of ['Viewer', 'Offline', 'All done']) {
    await page.locator('.source-menu:visible').click()
    await page.locator('.settings select').selectOption(mode)
    await page.keyboard.press('Escape')
    if (mode === 'All done') {
      await expect(page.locator('.clear')).toContainText('Release complete')
      await page.locator('.totals .Running').click()
      await expect(page.locator('.empty')).toContainText('No matching tasks')
    } else {
      await page.locator('.brief').last().click()
      await page.locator('.secondary').click()
      await expect(page.locator('form select')).toBeDisabled()
      await expect(page.locator('button[type=submit]')).toHaveCount(0)
      await page.locator('.circle').click()
    }
  }
})
test('install metadata and service worker load Studio offline', async ({ page, context }) => {
  const manifest = await (await page.request.get(new URL('manifest.webmanifest', origin).href)).json()
  expect(manifest.display).toBe('standalone')
  expect(manifest.icons).toHaveLength(3)
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await page.reload()
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('h1')).toHaveText('Overview')
  await expect(page.locator('.message')).toContainText('Offline')
  await page.locator('nav button').last().click()
  await expect(page.locator('.models')).toContainText('View only')
})
test('responsive layout, mobile drag and settings', async ({ page }) => {
  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
    [820, 940],
    [681, 921],
    [390, 844],
    [375, 667],
    [320, 640],
  ]) {
    await page.setViewportSize({ width, height })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (width <= 680)
      expect(
        await page.evaluate(
          () =>
            document.querySelector('.warning')!.getBoundingClientRect().bottom <
            document.querySelector('nav')!.getBoundingClientRect().top,
        ),
      ).toBeTruthy()
  }
  const nav = await page.locator('nav').boundingBox()
  await page.mouse.move(nav!.x + 25, nav!.y + 30)
  await page.mouse.down()
  await page.mouse.move(nav!.x + nav!.width - 20, nav!.y + 30, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('h1')).toHaveText('Models')
  await expect(page.locator('aside')).not.toHaveCSS('backdrop-filter', 'none')
  await page.locator('.source-menu:visible').click()
  await page.getByRole('switch', { name: 'Reduce transparency' }).click()
  await page.keyboard.press('Escape')
  await expect(page.locator('aside')).toHaveCSS('backdrop-filter', 'none')
})

const screens = ['Overview', 'Agents', 'Tasks', 'Activity', 'Models']

async function setAppearance(page: Page, light: boolean, solid: boolean) {
  await page.locator('.source-menu:visible').click()
  const dialog = page.getByRole('dialog', { name: 'Studio preferences' })
  for (const [name, checked] of [
    ['Dark mode', !light],
    ['Reduce transparency', solid],
  ] as const) {
    const toggle = dialog.getByRole('switch', { name })
    if ((await toggle.getAttribute('aria-checked')) !== String(checked)) await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', String(checked))
  }
  await page.keyboard.press('Escape')
}

async function checkAccessibility(page: Page, label: string) {
  const { violations } = await new AxeBuilder({ page }).analyze()
  const issues = violations
    .filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))
    .map((v) => [v.id, v.nodes.map((n) => n.target)])
  expect.soft(issues, label).toEqual([])
}

for (const light of [false, true]) {
  test(
    'screens and dialogs pass accessibility checks in ' + (light ? 'light' : 'dark') + ' mode',
    async ({ page }) => {
      if (light) await setAppearance(page, true, false)
      for (const name of screens) {
        await page.locator('nav').getByRole('button', { name }).click()
        await checkAccessibility(page, name)
      }
      await page
        .locator('.models')
        .getByRole('button', { name: /Backend/ })
        .click()
      await checkAccessibility(page, 'Model choices')
      await page.keyboard.press('Escape')
      await page.locator('.source-menu:visible').click()
      await checkAccessibility(page, 'Quick preferences')
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await checkAccessibility(page, 'Settings')
    },
  )
}

for (const [width, height] of [
  [1440, 900],
  [820, 1024],
  [390, 844],
  [320, 640],
]) {
  test(`all screens remain reachable at ${width}px in both themes and materials`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    const aside = page.locator('aside')
    const nav = page.getByRole('navigation')
    expect(
      await nav.getByRole('button').evaluateAll((buttons) =>
        buttons.every((el) => {
          const box = el.getBoundingClientRect()
          return box.width >= 44 && box.height >= 44 && box.left >= 0 && box.right <= innerWidth
        }),
      ),
    ).toBe(true)
    for (const light of [false, true]) {
      for (const solid of [false, true]) {
        await setAppearance(page, light, solid)
        await expect(page.locator('.studio')).toHaveCSS('color-scheme', light ? 'light' : 'dark')
        await expect(aside).toHaveCSS('backdrop-filter', solid ? 'none' : /blur/)
        for (const name of screens) {
          await nav.getByRole('button', { name }).click()
          await expect(page.locator('h1')).toHaveText(name)
          const card = page.locator('main .card:visible').first()
          await expect(card).toHaveCSS('backdrop-filter', 'none')
          await expect(card).toHaveCSS('background-image', 'none')
          await expect(page.locator('.page')).toHaveCSS('animation-name', 'none')
          const fits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
          expect(fits, name).toBe(true)
          if (width > 680) continue
          await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
          const last = await page.locator('main .page button:visible').last().boundingBox()
          expect(last!.y + last!.height, name).toBeLessThanOrEqual((await aside.boundingBox())!.y)
        }
      }
    }
  })
}

test('keyboard users return to the opener after closing settings and the model sheet', async ({
  page,
}) => {
  for (const width of [1280, 820, 390]) {
    await page.setViewportSize({ width, height: 844 })
    const settings = page.locator('.source-menu:visible')
    await settings.press('Enter')
    await expect(page.getByLabel('Demo state')).toHaveValue('In progress')
    await page.keyboard.press('Escape')
    await expect(settings).toBeFocused()
    await page.getByRole('navigation').getByRole('button', { name: 'Models' }).press('Enter')
    const role = page.getByRole('button', { name: /Backend/ })
    await role.press('Enter')
    const toggle = page.getByRole('switch', { name: 'Use Worker default' })
    await expect(toggle).toHaveAccessibleDescription('GPT-5.2 · High effort')
    await expect(page.getByLabel('Provider and model')).toBeDisabled()
    await toggle.press('Space')
    await expect(page.getByLabel('Provider and model')).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(role).toBeFocused()
  }
})

test('Settings keeps appearance in sync across quick preferences, reloads and system changes', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'no-preference' })
  const studio = page.locator('.studio')
  await expect(studio).toHaveCSS('background-color', 'rgb(15, 15, 15)')
  const settings = page.getByRole('button', { name: 'Settings', exact: true })
  await settings.click()
  await expect(page.locator('h1')).toHaveText('Settings')
  await expect(page.locator('.appearance-card')).toHaveCSS('background-color', 'rgb(26, 26, 26)')
  await page.getByRole('radio', { name: 'System' }).check()
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(studio).toHaveCSS('color-scheme', 'light')
  await page.getByRole('switch', { name: 'Reduce transparency' }).click()
  await page.getByRole('switch', { name: 'Reduce motion' }).click()
  await expect(page.locator('.settings-page')).toHaveCSS('animation-name', 'none')
  await page.reload()
  await expect(studio).toHaveCSS('color-scheme', 'light')
  await expect(page.locator('aside')).toHaveCSS('backdrop-filter', 'none')
  await page.locator('.source-menu:visible').click()
  await expect(page.getByRole('switch', { name: 'Dark mode' })).not.toBeChecked()
  await page.keyboard.press('Escape')
  await settings.click()
  await expect(page.getByRole('radio', { name: 'System' })).toBeChecked()
  await expect(page.getByRole('switch', { name: 'Reduce motion' })).toBeChecked()
  await page.getByLabel('Demo state').selectOption('Viewer')
  await page.getByRole('button', { name: 'Reset appearance' }).click()
  await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked()
  await expect(page.getByRole('switch', { name: 'Reduce motion' })).not.toBeChecked()
  await expect(page.locator('aside')).toHaveCSS('backdrop-filter', /blur/)
  await expect(page.getByLabel('Demo state')).toHaveValue('Viewer')
  await page.getByRole('button', { name: 'Model assignments' }).click()
  await expect(page.locator('.models')).toContainText('View only')
})

test('Settings returns to the same search and focus on desktop, tablet and phone', async ({ page }) => {
  await page.locator('nav').getByRole('button', { name: 'Tasks' }).click()
  await page.getByRole('searchbox').fill('#91')
  await page.getByRole('tab', { name: 'Dependencies' }).click()
  for (const width of [1440, 1024, 820, 390, 320]) {
    await page.setViewportSize({ width, height: 768 })
    const settings = page.getByRole('button', { name: 'Settings', exact: true })
    await settings.press('Enter')
    await expect(page.locator('h1')).toBeFocused()
    await expect(page.getByRole('heading', { name: 'Appearance' })).toBeVisible()
    await expect(page.locator('nav [aria-current]')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (width <= 680) await expect(page.locator('.top img')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(settings).toBeFocused()
    await expect(page.getByRole('searchbox')).toHaveValue('#91')
    await expect(page.getByRole('tab', { name: 'Dependencies' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  }
  await page.keyboard.press('Control+,')
  await expect(page.locator('h1')).toHaveText('Settings')
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('searchbox')).toBeFocused()
})

test('Settings explains unavailable storage and respects device motion', async ({ page }) => {
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('Storage unavailable', 'QuotaExceededError')
    }
  })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('switch', { name: 'Reduce motion' })).toBeDisabled()
  await page.getByRole('radio', { name: 'Light' }).check()
  await expect(page.getByRole('alert')).toContainText('Changes last until reload')
  await expect(page.locator('.studio')).toHaveCSS('color-scheme', 'light')
})

test.describe('phone touch input', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
  test('Settings supports touch and returns to the same phone view with a swipe', async ({ page }) => {
    await page.getByRole('navigation').getByRole('button', { name: 'Activity' }).tap()
    const filter = page.getByLabel('Filter activity by agent')
    await filter.selectOption('QA')
    await page.getByRole('button', { name: 'Settings', exact: true }).tap()
    await expect(page.locator('aside')).toBeHidden()
    await expect(page.getByRole('button', { name: 'Model assignments' })).toBeInViewport({ ratio: 1 })
    await page.getByText('Light', { exact: true }).tap()
    await expect(page.getByRole('radio', { name: 'Light' })).toBeChecked()
    const main = page.locator('main')
    await main.dispatchEvent('touchstart', { touches: [{ identifier: 1, clientX: 30, clientY: 200 }] })
    await main.dispatchEvent('touchend', {
      changedTouches: [{ identifier: 1, clientX: 220, clientY: 205 }],
    })
    await expect(page.locator('h1')).toHaveText('Activity')
    await expect(filter).toHaveValue('QA')
    await expect(page.getByRole('navigation').getByRole('button')).toHaveCount(5)
  })

  test('inspect failed checks and edit a future default from the phone', async ({ page }) => {
    const nav = page.getByRole('navigation')
    await nav.getByRole('button', { name: 'Activity' }).tap()
    await page.getByLabel('Filter activity by agent').selectOption('QA')
    await page.getByRole('tab', { name: /Failures/ }).tap()
    await expect(page.locator('.event-row')).toHaveCount(3)
    await page.locator('.event-row').first().tap()
    await expect(page.getByRole('dialog')).toContainText('Stabilize worker tests')
    await page.getByRole('button', { name: 'Close details' }).tap()
    await expect(page.getByLabel('Filter activity by agent')).toHaveValue('QA')

    await nav.getByRole('button', { name: 'Models' }).tap()
    await page.getByLabel('Filter roles by provider').selectOption('OpenAI')
    await expect(page.locator('.assignment-row')).toHaveCount(6)
    await page.getByRole('button', { name: 'Edit default' }).tap()
    await expect(page.locator('.affected-roles')).toContainText('6 subagents')
    await page.getByLabel('Provider and model').selectOption('GPT-5 mini')
    await page.getByRole('button', { name: 'Save for future runs' }).tap()
    await expect(page.locator('.assignment-row').first()).toContainText('GPT-5 mini')
    await nav.getByRole('button', { name: 'Activity' }).tap()
    await page.locator('.event-row').first().tap()
    await expect(page.locator('dd')).toHaveText(['GPT-5.2', 'GPT-5 mini'])
  })

  test('find a queued task and return to the dependency view on a phone', async ({ page }) => {
    await page.getByRole('navigation').getByRole('button', { name: 'Tasks' }).tap()
    const dock = await page.locator('aside').boundingBox()
    const end = await page.locator('.completed-toggle').boundingBox()
    expect(end!.y + end!.height).toBeLessThan(dock!.y)
    const search = page.getByRole('searchbox')
    expect((await search.boundingBox())!.width).toBe(44)
    await search.tap()
    await expect(search).toBeFocused()
    expect((await search.boundingBox())!.width).toBeGreaterThan(300)
    await search.fill('#91')
    await page.getByRole('tab', { name: 'Dependencies' }).tap()
    await expect(page.locator('.task-branch')).toHaveCount(1)
    await page.getByRole('button', { name: /Audit task permissions/ }).tap()
    await expect(page.getByRole('dialog')).toContainText('Planned model')
    await page.getByRole('dialog').getByRole('button', { name: 'Tasks' }).tap()
    await expect(page.getByRole('tab', { name: 'Dependencies' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(search).toHaveValue('#91')
    await page.getByRole('button', { name: 'Clear search' }).tap()
    await expect(page.locator('.task-branch')).toHaveCount(3)
  })

  test('tap a role, edit its next run, return to the dock and swipe between screens', async ({
    page,
  }) => {
    await page.getByRole('navigation').getByRole('button', { name: 'Models' }).tap()
    await page.getByRole('button', { name: /Backend/ }).tap()
    await page.getByRole('switch', { name: 'Use Worker default' }).tap()
    await page.getByLabel('Provider and model').selectOption('Sonnet 4.5')
    await page.getByRole('button', { name: 'Save for future runs' }).tap()
    await expect(page.getByRole('status')).toContainText('Sonnet 4.5')
    await page.getByRole('navigation').getByRole('button', { name: 'Overview' }).tap()
    await page.locator('.brief').last().tap()
    await expect(page.locator('dd')).toHaveText(['GPT-5.2', 'Sonnet 4.5'])
    const sheet = page.locator('.sheet-inner')
    await sheet.dispatchEvent('touchstart', { touches: [{ identifier: 1, clientX: 30, clientY: 200 }] })
    await sheet.dispatchEvent('touchend', {
      changedTouches: [{ identifier: 1, clientX: 230, clientY: 210 }],
    })
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page
      .locator('main')
      .dispatchEvent('touchstart', { touches: [{ identifier: 2, clientX: 330, clientY: 300 }] })
    await page
      .locator('main')
      .dispatchEvent('touchend', { changedTouches: [{ identifier: 2, clientX: 130, clientY: 315 }] })
    await expect(page.locator('h1')).toHaveText('Agents')
  })
})

test('production bundle and offline cache exclude the component catalog', async ({ page }) => {
  const files = await readdir('dist', { recursive: true })
  const catalog = /storybook|\.stories\.|iframe\.html|controls-form-fields--|foundations-surfaces--/i
  for (const file of files) {
    expect(file).not.toMatch(catalog)
    if (!/\.(js|css|html|webmanifest)$/.test(file)) continue
    const contents = await readFile('dist/' + file, 'utf8')
    expect(catalog.test(contents), file).toBe(false)
    if (file.endsWith('.css')) expect(contents.includes('gradient(')).toBe(false)
  }
  const urls = await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    const keys = await caches.keys()
    const requests = await Promise.all(keys.map(async (key) => (await caches.open(key)).keys()))
    return requests.flat().map((request) => request.url)
  })
  expect(urls.length).toBeGreaterThan(0)
  expect(urls.join(' ')).not.toMatch(catalog)
})

test('contrast and motion settings apply while Studio is open', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ contrast: 'more', reducedMotion: 'no-preference' })
  await expect(page.locator('aside')).toHaveCSS('backdrop-filter', 'none')
  await expect(page.locator('.lens')).not.toHaveCSS('transition-duration', '0s')
  await page.emulateMedia({ contrast: 'no-preference', reducedMotion: 'reduce' })
  await expect(page.locator('aside')).toHaveCSS('backdrop-filter', /blur/)
  await expect(page.locator('.lens')).toHaveCSS('transition-duration', '0s')
})

test('a failed save keeps the editor and the original assignment', async ({ page }) => {
  await page.getByRole('navigation').getByRole('button', { name: 'Models' }).click()
  const backend = page.getByRole('button', { name: /Backend/ })
  await backend.click()
  await page.getByRole('switch', { name: 'Use Worker default' }).click()
  await page.getByLabel('Provider and model').selectOption('Sonnet 4.5')
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('Storage unavailable', 'QuotaExceededError')
    }
  })
  await page.getByRole('button', { name: 'Save for future runs' }).click()
  await expect(page.getByRole('alert')).toContainText('could not save')
  await expect(page.getByLabel('Provider and model')).toHaveValue('Sonnet 4.5')
  await page.keyboard.press('Escape')
  await expect(backend).toContainText('GPT-5.2')
})

test.describe('Activity and model assignments', () => {
  test('activity combines agent, time, failure and earlier history filters', async ({ page }) => {
    await page.getByRole('navigation').getByRole('button', { name: 'Activity' }).click()
    const feed = page.locator('.event-row')
    await expect(feed).toHaveCount(8)
    await page.getByRole('button', { name: 'Show 1 earlier event' }).click()
    await expect(feed).toHaveCount(9)
    await expect(feed.last()).toContainText('Group task history')
    await expect(page.locator('.event-stack small')).toHaveText(['0', '1', '0', '2', '2', '4'])
    await page.locator('.event-bar').last().press('Enter')
    await expect(feed).toHaveCount(4)
    await page.getByRole('tab', { name: /All 4/ }).press('ArrowRight')
    await expect(feed).toHaveCount(1)
    await expect(feed).toContainText('09:40')
    await expect(page.locator('.agent-filter')).toContainText('QA')
    await page.getByRole('button', { name: /Clear time filter/ }).click()
    await expect(feed).toHaveCount(3)
    await page
      .locator('.agent-filter')
      .getByRole('button', { name: /Backend/ })
      .click()
    await expect(page.locator('.empty')).toContainText('No failures in this view')
    await page.getByRole('button', { name: 'Show all events' }).click()
    await page.getByRole('searchbox').fill('09:21')
    await expect(feed).toHaveCount(1)
    await feed.press('Enter')
    await expect(page.getByRole('dialog')).toContainText('Group task history')
    await page.keyboard.press('Escape')
    await expect(feed).toBeFocused()
  })

  test('search finds inactive roles and moving between assignment groups keeps keyboard focus', async ({
    page,
  }) => {
    await page.getByRole('navigation').getByRole('button', { name: 'Models' }).click()
    const search = page.getByRole('searchbox')
    const rows = page.locator('.assignment-row')
    await search.fill('architect')
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('Opus 4.5')
    await search.fill('unknown model')
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await page.getByRole('tab', { name: /Subagents/ }).press('ArrowRight')
    await expect(rows).toHaveCount(8)
    await page.getByRole('tab', { name: /Agents/ }).press('ArrowLeft')
    const backend = page.getByRole('button', { name: /Backend/ })
    await backend.press('Enter')
    await page.getByRole('switch', { name: 'Use Worker default' }).press('Space')
    await page.getByLabel('Provider and model').selectOption('Opus 4.5')
    await page.getByRole('button', { name: 'Max', exact: true }).press('Enter')
    await page.getByRole('button', { name: 'Save for future runs' }).press('Enter')
    await expect(backend).toBeFocused()
    await expect(backend).toContainText('Max')
    await expect(page.getByRole('region', { name: 'Custom' })).toContainText('Backend')
    await expect(page.locator('.default-model')).toContainText('5 of 8')
    await page.locator('.provider-choice').filter({ hasText: 'Anthropic' }).click()
    await expect(rows).toHaveCount(2)
    await backend.click()
    await page.getByRole('switch', { name: 'Use Worker default' }).click()
    await page.getByRole('button', { name: 'Save for future runs' }).click()
    await expect(rows).toHaveCount(1)
    await expect(page.locator('.default-model')).toContainText('6 of 8')
  })

  test('changing Worker after the release leaves completed assignments intact', async ({ page }) => {
    await page.locator('.source-menu:visible').click()
    await page.getByLabel('Demo state').selectOption('All done')
    await page.keyboard.press('Escape')
    const nav = page.getByRole('navigation')
    await nav.getByRole('button', { name: 'Models' }).click()
    await page.locator('.default-model').click()
    await expect(page.locator('.affected-roles')).toContainText('Backend')
    await expect(page.locator('.affected-roles')).not.toContainText('Frontend')
    await page.getByLabel('Provider and model').selectOption('Gemini Pro')
    await page.getByRole('button', { name: 'Save for future runs' }).click()
    await expect(page.getByRole('button', { name: /Backend/ })).toContainText('Gemini Pro')
    await expect(page.getByRole('button', { name: /Frontend/ })).toContainText('Sonnet 4.5')
    await nav.getByRole('button', { name: 'Activity' }).click()
    const completed = page.locator('.event-row').filter({ hasText: '#90' })
    await expect(completed).toContainText('GPT-5.2')
    await completed.click()
    await expect(page.locator('dd')).toHaveText(['GPT-5.2', 'Gemini Pro'])
  })

  test('viewer and offline access keep model forms read-only', async ({ page }) => {
    await page.getByRole('navigation').getByRole('button', { name: 'Models' }).click()
    for (const state of ['Viewer', 'Offline']) {
      await page.locator('.source-menu:visible').click()
      await page.getByLabel('Demo state').selectOption(state)
      await page.keyboard.press('Escape')
      await expect(page.locator('.dashboard-meta')).toContainText('View only')
      await page.getByRole('button', { name: /Backend/ }).click()
      await expect(page.getByRole('switch')).toBeDisabled()
      await expect(page.getByLabel('Provider and model')).toBeDisabled()
      await expect(page.getByText('Save for future runs')).toHaveCount(0)
      await page.keyboard.press('Escape')
    }
  })
})

test.describe('Task supervision', () => {
  test.beforeEach(async ({ page }) => {
    await page.getByRole('navigation').getByRole('button', { name: 'Tasks' }).click()
  })

  test('unfinished tasks are prioritized and search includes folded work', async ({ page }) => {
    const list = page.locator('.task-list')
    const rows = list.locator('.task-row')
    await expect(rows.locator('.status')).toHaveText([
      'Blocked',
      'Running',
      'Running',
      'Queued',
      'Queued',
      'Queued',
    ])
    await expect(rows.first()).toContainText('3 failures')
    await expect(rows.nth(1)).toContainText('Sonnet 4.5')
    await expect(rows.nth(1)).toContainText('8 min')
    const toggle = list.getByRole('button', { name: /9 completed tasks/ })
    await toggle.press('Enter')
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(rows).toHaveCount(15)
    await toggle.press('Enter')
    await expect(rows).toHaveCount(6)

    await page.keyboard.press('Control+k')
    const search = page.getByRole('searchbox')
    await expect(search).toBeFocused()
    await search.fill('#78')
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('Add status filters')
    await rows.press('Enter')
    await expect(page.getByRole('dialog')).toContainText('Completed run')
    await page.keyboard.press('Escape')
    await expect(rows).toBeFocused()
    await page.getByLabel('Filter tasks').selectOption('Queued')
    await expect(page.locator('.empty')).toContainText('No matching tasks')
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await expect(rows).toHaveCount(6)
    await expect(search).toHaveValue('')
  })

  test('dependency search keeps context and the list keeps its filter', async ({ page }) => {
    await page.getByLabel('Filter tasks').selectOption('Running')
    await page.getByRole('tab', { name: 'List' }).press('ArrowRight')
    const paths = page.locator('.dependency-group')
    const count = page.locator('.waiting-total')
    await expect(paths).toHaveCount(2)
    await expect(paths.first().locator('.task-id')).toHaveText(['#87', '#90', '#91'])
    await expect(paths.last()).toContainText('Release checks')
    await expect(count).toHaveText('3 waiting')
    await checkAccessibility(page, 'Task dependencies')

    const search = page.getByRole('searchbox')
    await search.fill('#87')
    await expect(count).toHaveText('2 waiting')
    await search.fill('Security')
    await expect(count).toHaveText('1 waiting')
    await expect(paths.locator('.task-id')).toHaveText(['#87', '#91'])
    await search.fill('unknown')
    await expect(page.locator('.empty')).toContainText('No matching dependencies')
    await page.getByRole('button', { name: 'Show all dependencies' }).click()
    await page.getByRole('tab', { name: 'List' }).click()
    await expect(page.getByLabel('Filter tasks')).toHaveValue('Running')
    await expect(page.locator('.task-row')).toHaveCount(2)
  })

  test('an offline task is inspectable and a finished release clears its dependencies', async ({
    page,
  }) => {
    await page.locator('.source-menu:visible').click()
    await page.getByLabel('Demo state').selectOption('Offline')
    await page.keyboard.press('Escape')
    await expect(page.locator('.task-access')).toContainText('09:42')
    await page.locator('.task-row').first().click()
    await page.getByRole('button', { name: 'View QA model' }).click()
    await expect(page.getByLabel('Provider and model')).toBeDisabled()
    await page.getByRole('button', { name: 'Close details' }).click()
    await page.locator('.source-menu:visible').click()
    await page.getByLabel('Demo state').selectOption('All done')
    await page.keyboard.press('Escape')
    await expect(page.locator('.task-summary')).toContainText('15 of 15 done')
    await expect(page.locator('.task-row')).toHaveCount(15)
    await expect(page.locator('.task-row .grow small')).toHaveCount(0)
    await page.getByLabel('Filter tasks').selectOption('Running')
    await page.getByRole('tab', { name: 'Dependencies' }).click()
    await expect(page.locator('.empty')).toContainText('No tasks waiting')
    await page.getByRole('button', { name: 'View tasks' }).click()
    await expect(page.locator('.task-row .Done')).toHaveCount(15)
  })
})

test.describe('Agent supervision', () => {
  test.beforeEach(async ({ page }) => {
    await page.getByRole('navigation').getByRole('button', { name: 'Agents' }).click()
  })

  test('work, checks and failed events share the selected time window', async ({ page }) => {
    const runs = page.locator('.timeline-row')
    await expect(runs).toHaveCount(3)
    await expect(runs.locator('.mark svg.lucide')).toHaveCount(3)
    await expect(page.locator('.time-axis time')).toHaveText(['09:27', '09:32', '09:37', '09:42'])
    for (const phase of ['work', 'check']) {
      const band = runs
        .first()
        .locator('.time-band.' + phase)
        .first()
      await expect(band).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    }
    const events = page.locator('.failure-point')
    await expect(events).toHaveCount(3)
    await page.getByRole('button', { name: '10m' }).click()
    await expect(events).toHaveCount(2)
    await expect(runs.last()).toContainText('2 failures')
    await page.getByRole('button', { name: '30m' }).click()
    await expect(page.locator('.time-axis time').first()).toHaveText('09:12')
    await expect(events).toHaveCount(3)
    await runs.last().press('Enter')
    await expect(page.locator('.history .flex')).toHaveCount(3)
    await page.keyboard.press('Escape')
    await expect(runs.last()).toBeFocused()
  })

  test('directory search covers all roles, assignments and current tasks', async ({ page }) => {
    await page.getByRole('tab', { name: 'Run timeline' }).press('ArrowRight')
    const results = page.locator('.role-groups .line')
    await expect(results).toHaveCount(16)
    await expect(results.locator('.mark svg.lucide')).toHaveCount(16)
    const roleIcons = results.locator('.mark')
    await expect(roleIcons.first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(roleIcons.first()).toHaveCSS('background-image', 'none')
    const input = page.getByRole('searchbox', { name: 'Search directory' })
    await input.fill('#90')
    await expect(results).toContainText('Backend')
    await expect(results).toContainText('Queued')
    await results.click()
    await expect(page.getByRole('dialog')).toContainText('Add dev link CLI')
    await page.keyboard.press('Escape')
    await input.fill('Validate worktree IDs')
    await expect(results).toContainText('Running')
    await input.fill('#91')
    await expect(results).toContainText('Security')
    await expect(results).toContainText('Queued')
    await results.click()
    await expect(page.getByRole('dialog')).toContainText('Audit task permissions')
    await page.keyboard.press('Escape')
    await input.fill('opus 4.5')
    await expect(results).toContainText('Architect')
    await results.click()
    await expect(page.getByLabel('Provider and model')).toHaveValue('Opus 4.5')
    await page.keyboard.press('Escape')
    await input.fill('unknown role')
    await expect(page.locator('.empty')).toContainText('No matching agents')
    await page.getByRole('button', { name: 'Clear search' }).click()
    await expect(results).toHaveCount(16)
    await checkAccessibility(page, 'Agent directory')
  })

  test('changing the next model keeps the recorded run and supports read-only states', async ({
    page,
  }) => {
    const next = page.locator('.next-models').getByRole('button', { name: /Backend/ })
    await expect(next).toContainText('Inherited')
    await next.click()
    await page.getByRole('switch', { name: 'Use Worker default' }).click()
    await page.getByLabel('Provider and model').selectOption('Sonnet 4.5')
    await page.getByRole('button', { name: 'Save for future runs' }).click()
    await expect(next).toContainText('Sonnet 4.5')
    await expect(page.locator('.timeline-row').filter({ hasText: 'Backend' })).toContainText('GPT-5.2')
    for (const mode of ['Viewer', 'Offline', 'All done']) {
      await page.locator('.source-menu:visible').click()
      await page.getByLabel('Demo state').selectOption(mode)
      await page.keyboard.press('Escape')
      if (mode === 'All done') {
        await expect(page.locator('.roster .empty')).toContainText('All tasks complete')
        await expect(page.locator('.timeline-row')).toHaveCount(0)
        break
      }
      if (mode === 'Offline')
        await expect(page.locator('.agent-summary')).toContainText('Snapshot from 09:42')
      await next.click()
      await expect(page.getByLabel('Provider and model')).toBeDisabled()
      await page.keyboard.press('Escape')
    }
  })

  test('phone layouts keep timing controls and the final directory row reachable', async ({ page }) => {
    for (const [width, height] of [
      [390, 844],
      [320, 640],
    ]) {
      await page.setViewportSize({ width, height })
      await page.getByRole('combobox', { name: 'Timeline duration' }).selectOption('10m')
      await expect(page.locator('.failure-point')).toHaveCount(2)
      const dock = await page.locator('aside').boundingBox()
      const timeline = await page.locator('.run-timeline').boundingBox()
      expect(timeline!.y + timeline!.height).toBeLessThan(dock!.y)
      await page.getByRole('tab', { name: /Directory/ }).click()
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
      const bottom = await page
        .locator('.role-groups .line')
        .evaluateAll((rows) => Math.max(...rows.map((row) => row.getBoundingClientRect().bottom)))
      expect(bottom).toBeLessThanOrEqual(dock!.y)
      await page.getByRole('tab', { name: 'Run timeline' }).click()
      await page.evaluate(() => window.scrollTo(0, 0))
    }
  })
})
