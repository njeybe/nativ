import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { fixture } from './fixture.ts'

const cacheKey = 'nativ-studio.live.snapshot.v1'
const sizes = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone 390 px', width: 390, height: 844 },
]
const snapshot = '**/api/snapshot'

let host: Awaited<ReturnType<typeof fixture>>

test.use({ serviceWorkers: 'block' })
test.beforeEach(async () => {
  host = await fixture()
})
test.afterEach(() => host.close())

async function connect(page: Page) {
  await page.goto(host.issueLink())
  await expect(page.locator('h1')).toHaveText('Overview')
  await expect(page.locator('.source-menu:visible')).toHaveText('Read-only')
}

async function refresh(page: Page) {
  await page.locator('.project-stamp:visible').getByRole('button', { name: 'Refresh project' }).click()
}

async function forgetSnapshot(page: Page) {
  await page.evaluate((key) => localStorage.removeItem(key), cacheKey)
}

// Sets the saved snapshot's time, so a test can read the age line for a known age.
async function saveAt(page: Page, at: number) {
  await page.evaluate(
    ([key, time]) => {
      const saved = JSON.parse(localStorage.getItem(key as string) as string)
      saved.snapshot.at = time as number
      localStorage.setItem(key as string, JSON.stringify(saved))
    },
    [cacheKey, at],
  )
}

async function expectNoDemo(page: Page) {
  await expect(page.getByLabel('Demo state')).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('Gemini Flash')
}

function reply(page: Page, status: number, code?: string) {
  return page.route(snapshot, (route) =>
    route.fulfill({ status, json: { error: 'Refused for the test.', code } }),
  )
}

for (const size of sizes) {
  test.describe(size.name, () => {
    test.use({ viewport: { width: size.width, height: size.height } })

    test('an unreachable host with a snapshot names the host, the age and a way back', async ({
      page,
    }) => {
      await connect(page)
      await page.route(snapshot, (route) => route.abort())
      await refresh(page)
      const notice = page.locator('.connection-notice')
      await expect(notice).toContainText('Can’t reach Studio.')
      await expect(notice).toContainText('Snapshot from less than a minute ago. Changes are paused.')
      await expect(page.locator('.business-panel')).toContainText('The cost is not available here.')
      await expectNoDemo(page)
      await page.unroute(snapshot)
      await notice.getByRole('button', { name: 'Try again' }).click()
      await expect(page.locator('.source-menu:visible')).toHaveText('Read-only')
      await expect(notice).toHaveCount(0)
    })

    test('an unreachable host without a snapshot shows only the card', async ({ page }) => {
      await connect(page)
      await forgetSnapshot(page)
      await page.route(snapshot, (route) => route.abort())
      await page.reload()
      await expect(page.locator('.connect h1')).toHaveText('Can’t reach Studio.')
      await expect(page.locator('.connect')).toContainText(
        'No saved project in this browser. Changes are paused. Check your connection to Studio.',
      )
      await expect(page.getByRole('navigation')).toHaveCount(0)
      await expectNoDemo(page)
      await page.unroute(snapshot)
      await page.getByRole('button', { name: 'Try again' }).click()
      await expect(page.locator('h1')).toHaveText('Overview')
    })

    test('Core down with a snapshot names Core and comes back by itself', async ({ page }) => {
      await connect(page)
      host.state.offline = true
      await refresh(page)
      const notice = page.locator('.connection-notice')
      await expect(notice).toContainText('Studio can’t reach nativ Core.')
      await expect(notice).toContainText('Snapshot from less than a minute ago. Changes are paused.')
      await expect(notice.getByRole('button', { name: 'Try again' })).toBeVisible()
      await expectNoDemo(page)
      host.state.offline = false
      await expect(page.locator('.source-menu:visible')).toHaveText('Read-only', { timeout: 12000 })
      await expect(notice).toHaveCount(0)
    })

    test('Core down without a snapshot shows one centered card', async ({ page }) => {
      await connect(page)
      await forgetSnapshot(page)
      host.state.offline = true
      await page.reload()
      await expect(page.locator('.connect h1')).toHaveText('Studio can’t reach nativ Core.')
      await expect(page.locator('.connect')).toContainText(
        'No saved project in this browser. Changes are paused.',
      )
      await expect(page.locator('.connect')).not.toContainText('Check your connection')
      await expect(page.getByRole('navigation')).toHaveCount(0)
      await expectNoDemo(page)
      host.state.offline = false
      await page.getByRole('button', { name: 'Try again' }).click()
      await expect(page.locator('h1')).toHaveText('Overview')
    })

    test('an unclassified failure says it could not load, with and without a snapshot', async ({
      page,
    }) => {
      await connect(page)
      await reply(page, 500)
      await refresh(page)
      await expect(page.locator('.connection-notice')).toContainText('Couldn’t load the project.')
      await expect(page.locator('.connection-notice')).not.toContainText('incompatible')
      await forgetSnapshot(page)
      await page.reload()
      await expect(page.locator('.connect h1')).toHaveText('Couldn’t load the project.')
      await expect(page.locator('.connect')).toContainText(
        'No saved project in this browser. Changes are paused.',
      )
      await expectNoDemo(page)
    })

    test('a 503 without the Core code is not blamed on Core', async ({ page }) => {
      await connect(page)
      await reply(page, 503)
      await refresh(page)
      const notice = page.locator('.connection-notice')
      await expect(notice).toContainText('Couldn’t load the project.')
      await expect(notice).not.toContainText('nativ Core')
    })

    test('an incompatible Core replaces the dashboard and recovery returns to live', async ({
      page,
    }) => {
      await connect(page)
      await reply(page, 503, 'core-incompatible')
      await refresh(page)
      await expect(page.locator('.connect h1')).toHaveText('Core changed while Studio was open.')
      await expect(page.locator('.connect')).toContainText(
        'This version of Studio can’t work with the new Core. Changes are paused.',
      )
      await expect(page.locator('.connect')).toContainText(
        'On this computer, restart nativ studio with the version of nativ that runs Core.',
      )
      await expect(page.getByRole('navigation')).toHaveCount(0)
      await expect(page.locator('.connect button')).toHaveCount(0)
      await expectNoDemo(page)
      await page.unroute(snapshot)
      await expect(page.locator('.source-menu:visible')).toHaveText('Read-only', { timeout: 12000 })
    })

    test('an older browser reloads the shell once and never loops', async ({ page }) => {
      await connect(page)
      let outdated = true
      await page.route(snapshot, (route) =>
        outdated
          ? route.fulfill({ status: 426, json: { error: 'Old.', code: 'browser-outdated' } })
          : route.continue(),
      )
      await refresh(page)
      await expect(page.locator('.connect h1')).toHaveText('Studio has been updated.')
      await expect(page.locator('.connect')).toContainText(
        'This browser is using an older version. Reload to use the version on this computer.',
      )
      await expect(page.getByRole('navigation')).toHaveCount(0)
      await expectNoDemo(page)
      let loads = 0
      page.on('request', (request) => {
        if (request.isNavigationRequest()) loads++
      })
      outdated = false
      await page.getByRole('button', { name: 'Reload Studio' }).click()
      await expect(page.locator('h1')).toHaveText('Overview')
      await page.waitForTimeout(1000)
      expect(loads).toBe(1)
    })

    test('a rejected session clears saved data and returns to sign in', async ({ page }) => {
      await connect(page)
      await reply(page, 401)
      await refresh(page)
      await expect(page.locator('h1')).toHaveText('Open Studio again')
      expect(await page.evaluate((key) => localStorage.getItem(key), cacheKey)).toBeNull()
    })
  })
}

test('the offline notice is one row with Try again on the right on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await connect(page)
  await page.route(snapshot, (route) => route.abort())
  await refresh(page)
  const text = await page.locator('.connection-notice > span').boundingBox()
  const button = await page.locator('.connection-notice .button').boundingBox()
  expect(text && button && button.x > text.x + text.width - 1).toBe(true)
  expect(Math.abs((button?.y ?? 0) - (text?.y ?? 0))).toBeLessThan(40)
})

test('on a phone Try again sits under the text and is not full width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await connect(page)
  await page.route(snapshot, (route) => route.abort())
  await refresh(page)
  const text = await page.locator('.connection-notice > span').boundingBox()
  const button = await page.locator('.connection-notice .button').boundingBox()
  const notice = await page.locator('.connection-notice').boundingBox()
  expect(button && text && button.y >= text.y + text.height - 1).toBe(true)
  expect(button && notice && button.width < notice.width / 2).toBe(true)
})

test('the age line follows the saved time and uses the date for a skewed clock', async ({ page }) => {
  const now = Date.now()
  await page.clock.setFixedTime(now)
  await connect(page)
  await page.route(snapshot, (route) => route.abort())
  const minute = 60000
  const cases: [number, string][] = [
    [-12 * minute, 'Snapshot from 12 min ago. Changes are paused.'],
    [-3 * 60 * minute, 'Snapshot from 3 hours ago. Changes are paused.'],
    [-2 * 24 * 60 * minute, 'Snapshot from 2 days ago. Changes are paused.'],
  ]
  for (const [offset, text] of cases) {
    await saveAt(page, now + offset)
    await page.reload()
    await expect(page.locator('.connection-notice')).toContainText(text)
  }
  await saveAt(page, now + 3 * 60 * minute)
  await page.reload()
  const notice = page.locator('.connection-notice')
  await expect(notice).toContainText('Changes are paused.')
  await expect(notice).not.toContainText(' ago')
})

test('the age line updates each minute', async ({ page }) => {
  await page.clock.install()
  await connect(page)
  await page.route(snapshot, (route) => route.abort())
  await refresh(page)
  const notice = page.locator('.connection-notice')
  await expect(notice).toContainText('less than a minute ago')
  await page.clock.fastForward('02:30')
  await expect(notice).toContainText('Snapshot from 2 min ago')
})

test('Reload Studio clears an old shell cache before it reloads', async ({ page }) => {
  await connect(page)
  await page.evaluate(() => caches.open('old-shell'))
  await page.route(snapshot, (route) =>
    route.fulfill({ status: 426, json: { error: 'Old.', code: 'browser-outdated' } }),
  )
  // The background poll finds the outdated client on its own.
  await expect(page.locator('.connect h1')).toHaveText('Studio has been updated.', {
    timeout: 12000,
  })
  await page.unroute(snapshot)
  await page.getByRole('button', { name: 'Reload Studio' }).click()
  await expect(page.locator('h1')).toHaveText('Overview')
  expect(await page.evaluate(async () => (await caches.keys()).includes('old-shell'))).toBe(false)
})

test.describe('Tasks board states', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('an archived milestone with no tasks offers every task again', async ({ page }) => {
    await connect(page)
    await page.goto(host.address + '/#page=Tasks&milestone=m1')
    await expect(page.getByText('Milestone archived')).toBeVisible()
    await expect(page.getByText('No tasks from this milestone are in the snapshot.')).toBeVisible()
    await page.getByRole('button', { name: 'Show all tasks' }).click()
    await expect(page.locator('.task-entry .line').first()).toBeVisible()
  })

  test('a search with no match keeps through Settings and clears back to the board', async ({
    page,
  }) => {
    await connect(page)
    await page.goto(host.address + '/#page=Tasks&milestone=m2')
    const search = page.getByRole('searchbox')
    await search.fill('zzz-nothing')
    await expect(page.getByText('No matching tasks')).toBeVisible()
    await page.locator('.settings-entry:visible').click()
    await expect(page.locator('h1')).toHaveText('Settings')
    await page.getByRole('button', { name: 'Done' }).click()
    await expect(search).toHaveValue('zzz-nothing')
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await expect(search).toHaveValue('')
    await expect(page.locator('.task-entry .line').first()).toBeVisible()
  })

  test('finished tasks are listed under Finished only', async ({ page }) => {
    await connect(page)
    await page.goto(host.address + '/#page=Tasks&milestone=m2')
    await page.getByRole('button', { name: 'Finished', exact: true }).click()
    await expect(page.locator('.task-entry', { hasText: 'Work finished.' })).toHaveCount(1)
    await expect(page.locator('.task-entry .task-state', { hasText: 'Finished' })).toHaveCount(1)
  })
})

async function connectOwner(page: Page) {
  await page.goto(host.issueLink(true))
  await expect(page.locator('h1')).toHaveText('Overview')
}

test.describe('Models states', () => {
  test('a failed provider read keeps assignments visible and says changes are paused', async ({
    page,
  }) => {
    host.state.failing.add('providers')
    await connectOwner(page)
    await page.goto(host.address + '/#page=Models')
    const models = page.locator('.models')
    await expect(models).toContainText('Couldn’t load providers.')
    await expect(models).toContainText('Assignments are still visible. Model changes are paused.')
    await expect(models.getByRole('button', { name: 'Refresh' })).toBeVisible()
    await expect(models.getByRole('button', { name: /Developer/ })).toBeVisible()
    await expect(models).not.toContainText('No provider connected.')
  })

  test('no connected provider is a different message from a failed read', async ({ page }) => {
    await page.route('**/api/snapshot', async (route) => {
      const response = await route.fetch()
      const body = await response.json()
      await route.fulfill({ response, json: { ...body, providers: 'none', canEdit: false } })
    })
    await connectOwner(page)
    await page.goto(host.address + '/#page=Models')
    const models = page.locator('.models')
    await expect(models).toContainText('No provider connected.')
    await expect(models).toContainText('Choose a provider to connect your first model.')
    await expect(
      models.locator('.model-notice').getByRole('button', { name: 'Providers and keys' }),
    ).toBeVisible()
    await expect(models).not.toContainText('Couldn’t load providers.')
    await expect(models.getByRole('button', { name: /Developer/ })).toBeVisible()
  })

  test('an unknown reason with no models says no models are available', async ({ page }) => {
    await page.route('**/api/snapshot', async (route) => {
      const response = await route.fetch()
      const body = await response.json()
      await route.fulfill({ response, json: { ...body, providers: 'ok', canEdit: false } })
    })
    await connectOwner(page)
    await page.goto(host.address + '/#page=Models')
    const models = page.locator('.models')
    await expect(models).toContainText('No models available.')
    await expect(models).toContainText('Check providers in the terminal to change models.')
    await expect(models.getByRole('button', { name: /Developer/ }).first()).toBeVisible()
  })

  test('an owner whose provider check is still running sees that models are being checked', async ({
    page,
  }) => {
    host.state.hang.push('providers')
    await connectOwner(page)
    await page.goto(host.address + '/#page=Models')
    const models = page.locator('.models')
    await expect(models).toContainText('Checking which models are available.')
    await expect(models).not.toContainText('No models available.')
  })

  test('an owner with no role settings is not told that models are being checked', async ({ page }) => {
    await page.route('**/api/snapshot', async (route) => {
      const response = await route.fetch()
      const body = await response.json()
      delete body.providers
      await route.fulfill({
        response,
        json: { ...body, canEdit: false, snapshot: { ...body.snapshot, roles: [] } },
      })
    })
    await connectOwner(page)
    await page.goto(host.address + '/#page=Models')
    await expect(page.getByText('Model settings unavailable')).toBeVisible()
    await expect(page.getByText('Checking which models are available.')).toHaveCount(0)
  })

  test('a viewer sees the viewer wording and the jobs without changing them', async ({ page }) => {
    await connect(page)
    await page.goto(host.address + '/#page=Models')
    const models = page.locator('.models')
    await expect(models).toContainText('Read-only. To change models, run nativ studio in a terminal.')
    await expect(models.getByRole('button', { name: /Builder/ })).toBeVisible()
    await expect(models.locator('.provider-filter')).toHaveCount(0)
  })

  test('a search with no match offers to clear the filters', async ({ page }) => {
    await connectOwner(page)
    await page.goto(host.address + '/#page=Models')
    await page.getByRole('searchbox').fill('zzzz')
    const models = page.locator('.models')
    await expect(models).toContainText('No matching roles')
    await models.getByRole('button', { name: 'Clear filters' }).click()
    await expect(models.getByRole('button', { name: /Developer/ })).toBeVisible()
  })
})

for (const size of sizes) {
  test.describe(`no decoration behind the pages at ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } })

    test('the ribbons stay hidden on every main page and on Needs you', async ({ page }) => {
      await connectOwner(page)
      for (const name of ['Overview', 'Agents', 'Tasks', 'Activity', 'Models', 'Settings']) {
        await page.evaluate((hash) => (location.hash = 'page=' + hash), name)
        await expect(page.locator('h1')).toHaveText(name)
        await expect(page.locator('.ribbons')).toBeHidden()
      }
      await page.evaluate(() => (location.hash = 'page=Overview&requests=1'))
      await expect(page.locator('.requests-page')).toBeVisible()
      await expect(page.locator('.ribbons')).toBeHidden()
    })

    test('the ribbons stay hidden on a technical tool', async ({ page }) => {
      await connectOwner(page)
      await page.goto(host.address + '/#page=Settings&technical=runs')
      await expect(page.locator('.ribbons')).toBeHidden()
    })
  })
}

const pages = ['Overview', 'Agents', 'Tasks', 'Activity', 'Models', 'Settings']
const modes = ['owner', 'viewer', 'offline'] as const
const widths = [1440, 820, 390, 320]

async function signInAs(page: Page, owner: boolean) {
  await page.goto(host.issueLink(owner))
  await expect(page.locator('h1')).toHaveText('Overview')
  await expect(page.locator('.source-menu:visible')).toHaveText(owner ? 'Live' : 'Read-only')
}

for (const mode of modes) {
  for (const width of widths) {
    test(`all six pages fit and pass axe as ${mode} at ${width} px in both themes`, async ({ page }) => {
      test.setTimeout(120000)
      await page.setViewportSize({ width, height: 844 })
      await signInAs(page, mode !== 'viewer')
      if (mode === 'offline') {
        host.state.offline = true
        await page.evaluate(() => window.dispatchEvent(new Event('offline')))
        await expect(page.locator('.source-menu:visible')).toHaveText('Offline')
      }
      for (const name of pages) {
        await page.evaluate((hash) => (location.hash = 'page=' + hash), name)
        await expect(page.locator('h1')).toHaveText(name)
        for (const theme of ['dark', 'light']) {
          await page.evaluate((next) => {
            const root = document.querySelector('.studio') as HTMLElement
            root.classList.remove('dark', 'light')
            root.classList.add(next)
          }, theme)
          const fits = await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          )
          expect(fits, `${name} ${theme} overflows`).toBe(true)
          const scan = await new AxeBuilder({ page }).analyze()
          const serious = scan.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))
          expect(
            serious.map((v) => v.id + ' ' + v.nodes[0]?.target),
            `${name} ${theme}`,
          ).toEqual([])
        }
      }
    })
  }
}
