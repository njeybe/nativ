import { test, expect, type Page } from '@playwright/test'
import { fixture } from './fixture.ts'

let host: Awaited<ReturnType<typeof fixture>>

test.beforeEach(async () => {
  host = await fixture()
})
test.afterEach(() => host.close())

const destinations = ['Overview', 'Agents', 'Tasks', 'Activity', 'Models']

async function connect(page: Page, owner = false) {
  await page.goto(host.issueLink(owner))
  await expect(page.locator('h1')).toHaveText('Overview')
  await expect(page.locator('.source-menu:visible')).toHaveText(owner ? 'Live' : 'Read-only')
}

function nav(page: Page, name: string) {
  return page.getByRole('navigation').getByRole('button', { name })
}

function signal(page: Page, name: 'online' | 'offline') {
  return page.evaluate((type) => window.dispatchEvent(new Event(type)), name)
}

async function openSettings(page: Page) {
  await page.keyboard.press('Control+,')
  await expect(page.locator('h1')).toHaveText('Settings')
}

// Board rows show plain outcomes, so a task is found by its id in the search.
async function openTask(page: Page, id: string) {
  await page.getByRole('searchbox').fill(id)
  await page.locator('.tasks').getByRole('button').first().click()
}

async function openTechnical(page: Page, tool: string) {
  await openSettings(page)
  await page.getByRole('button', { name: 'Technical' }).click()
  await page.getByRole('button', { name: tool }).click()
}

function noOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
}

test('Add task gives copyable guidance and returns focus when done', async ({ page }) => {
  await connect(page, true)
  await openTechnical(page, 'Add task')
  const add = page.getByRole('button', { name: 'Add task' })
  await add.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('architect')
  await expect(dialog).toContainText('terminal')
  await expect(dialog.locator('code')).toHaveText('nativ task add "Task title"')
  await dialog.getByRole('button', { name: 'Copy command' }).click()
  await expect(dialog.getByRole('status')).toContainText(/Command copied|copy it manually/)
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(add).toBeFocused()
  expect(host.state.controls).toEqual([])
})

test('Pause plan lives in the shared plan controls and in no transcript', async ({ page }) => {
  await connect(page, true)
  const area = page.getByRole('region', { name: 'Plan controls' })
  await area.getByRole('button', { name: 'Run plan', exact: true }).click()
  await expect(area).toContainText('Plan running')
  // The Tasks filter "Paused" is not the plan's Pause button.
  const pause = page.getByRole('button', { name: /^Pause( plan)?$/ })
  for (const screen of ['Overview', 'Agents', 'Tasks', 'Activity']) {
    await nav(page, screen).click()
    await expect(pause).toHaveCount(1)
    await expect(area.getByRole('button', { name: 'Pause plan' })).toBeVisible()
  }
  const dialog = page.getByRole('dialog')
  await nav(page, 'Tasks').click()
  await openTask(page, 'task-87')
  await dialog.getByText('Technical details', { exact: true }).click()
  await dialog.getByRole('tab', { name: 'Transcript' }).click()
  await expect(dialog).toContainText('Checking IDs')
  await expect(dialog.getByRole('button', { name: /Pause/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.goto(host.address + '/#page=Settings&technical=timeline')
  await page.locator('.timeline-row').filter({ hasText: 'Backend' }).click()
  await expect(dialog.getByRole('button', { name: /Pause/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await area.getByRole('button', { name: 'Pause plan' }).click()
  await expect(area).toContainText('Plan paused')
  expect(host.state.controls).toEqual(['queue/start {}', 'queue/pause {"resume":false}'])
})

for (const owner of [false, true]) {
  test(`one unmatched escalation shows the same count everywhere for a ${owner ? 'owner' : 'viewer'}`, async ({
    page,
  }) => {
    Object.assign(host.state.escalations[0], {
      taskId: 'task-999',
      classification: 'REQUIRE_HUMAN_DECISION',
    })
    await connect(page, owner)
    const dialog = page.getByRole('region', { name: 'Needs you' })
    await expect(page.locator('.needs-you strong')).toHaveText('1')
    await expect(page.locator('.needs-you')).toHaveAttribute('title', 'No matching task')
    await page.locator('.request-link').click()
    await expect(dialog.locator('.decision-row')).toHaveCount(1)
    await expect(dialog).toContainText('No matching task')
    await dialog.locator('.decision-row').first().click()
    await expect(dialog).toContainText('The proposed change needs owner review.')
    await expect(dialog).toContainText('No matching task')
    await expect(dialog).not.toContainText('No decisions waiting')
  })
}

test('every worktree row opens something and a branch-only row opens its changes', async ({ page }) => {
  await connect(page, true)
  await openTechnical(page, 'Worktrees')
  const dialog = page.getByRole('dialog')
  const rows = [
    { title: 'Write the changelog #86', action: 'Changes' },
    { title: 'Validate worktree IDs #87', action: 'Transcript' },
    { title: 'feature/notes', action: 'Changes' },
  ]
  for (const { title, action } of rows) {
    const row = page.locator('.technical-row', { hasText: title })
    await expect(row).toContainText(action)
    await row.getByRole('button', { name: action, exact: true }).click()
    await expect(dialog).toBeVisible()
    if (action === 'Transcript') {
      await expect(dialog.getByRole('tab', { name: 'Transcript' })).toHaveAttribute(
        'aria-selected',
        'true',
      )
      await expect(dialog.getByRole('listitem')).toHaveCount(2)
      await expect(dialog).toContainText('Checking IDs')
      await expect(dialog.getByRole('switch', { name: 'Raw log' })).not.toBeChecked()
    }
    if (title === 'feature/notes') {
      await expect(dialog).toHaveAccessibleName('feature/notes')
      await expect(dialog).toContainText('1 file changed on this branch.')
      await expect(dialog).toContainText('+branch notes')
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
})

for (const [label, size] of [
  ['desktop', { width: 1440, height: 900 }],
  ['phone', { width: 390, height: 844 }],
] as const) {
  test(`on a ${label} all five destinations, Settings and Needs you fit and open`, async ({ page }) => {
    await page.setViewportSize(size)
    await connect(page, true)
    for (const name of destinations) {
      await nav(page, name).click()
      await expect(page.locator('h1')).toHaveText(name)
      expect(await noOverflow(page), name).toBe(true)
    }
    await nav(page, 'Overview').click()
    await page.locator('.request-link').click()
    await expect(page.getByRole('region', { name: 'Needs you' })).toBeVisible()
    expect(await noOverflow(page), 'Needs you').toBe(true)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await openSettings(page)
    expect(await noOverflow(page), 'Settings').toBe(true)
    await expect(page.locator('nav button')).toHaveCount(5)
  })
}

const writeRoutes = [
  ['PUT', 'model'],
  ['POST', 'proofs/decide'],
  ['POST', 'decide'],
  ['POST', 'review/bulk'],
  ['POST', 'review/bulk/undo'],
  ['POST', 'plan'],
  ['POST', 'agents/stop'],
  ['POST', 'task'],
  ['PUT', 'home'],
  ['PUT', 'settings'],
  ['POST', 'worktrees/action'],
  ['POST', 'inbox'],
  ['POST', 'tasks/release'],
  ['POST', 'triage/evaluate'],
  ['POST', 'triage/config'],
  ['POST', 'style/decide'],
  ['POST', 'digest/undo'],
  ['POST', 'digest/seen'],
  ['POST', 'providers/refresh'],
  ['POST', 'benchmarks/run'],
] as const

function noHostWrites() {
  expect(host.state.writes).toBe(0)
  expect(host.state.controls).toEqual([])
  expect(host.state.forwarded).toEqual([])
  expect(host.state.unauthorizedWrites).toBe(0)
}

for (const owner of [false, true]) {
  test(`${owner ? 'an offline owner' : 'a viewer'} sends no write request on any destination`, async ({
    page,
  }) => {
    await connect(page, owner)
    if (owner) {
      host.state.offline = true
      await signal(page, 'offline')
      await expect(page.locator('.source-menu:visible')).toHaveText('Offline')
    }
    const writes: string[] = []
    page.on('request', (request) => {
      if (request.method() !== 'GET') writes.push(request.method() + ' ' + request.url())
    })
    for (const name of destinations) {
      await nav(page, name).click()
      await expect(page.locator('h1')).toHaveText(name)
    }
    await nav(page, 'Tasks').click()
    await openTask(page, 'task-87')
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await nav(page, 'Overview').click()
    await page.locator('.request-link').click()
    await expect(page.getByRole('region', { name: 'Needs you' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await openSettings(page)
    await page.goto(host.address + '/#page=Settings&technical=limits')
    if (!owner) await expect(page.getByLabel('Parallel tasks')).toBeDisabled()
    expect(writes).toEqual([])
    noHostWrites()
  })
}

test('the host refuses every write route for a viewer cookie with 403', async ({ request }) => {
  const headers = { 'x-studio': '1', origin: host.address }
  const opened = await request.get(host.issueLink(false), { maxRedirects: 0 })
  expect(opened.status()).toBe(303)
  for (const [method, route] of writeRoutes) {
    const reply = await request.fetch(host.address + '/api/' + route, { method, headers, data: {} })
    expect(reply.status(), method + ' ' + route).toBe(403)
  }
  noHostWrites()
})

test('every destination, Tasks tab and inspector tab reopens after a reload', async ({ page }) => {
  await connect(page, true)
  for (const name of [...destinations, 'Settings']) {
    await page.goto(host.address + '/#page=' + name)
    await page.reload()
    await expect(page.locator('h1')).toHaveText(name)
  }
  const tabs = ['Overview', 'Transcript', 'Changes', 'Checks', 'Evidence', 'Decisions']
  for (const label of ['Board', 'Flow', 'Worktrees']) {
    const view = label.toLowerCase()
    for (const tab of tabs) {
      const link = `#page=Tasks&tasks=${view}&milestone=m2&task=task-87&tab=${tab.toLowerCase()}`
      await page.goto(host.address + '/' + link)
      await page.reload()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toHaveAccessibleName('No plain description yet')
      await expect(dialog.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true')
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      if (label === 'Board') await expect(page).toHaveURL(/milestone=m2/)
      else await expect(page.locator('#technical-tool-title')).toHaveText(
        label === 'Flow' ? 'Transcripts and raw logs' : 'Worktrees',
      )
    }
  }
})

test('closing the Studio host leaves Core unchanged and a restart replays nothing', async ({ page }) => {
  await connect(page, true)
  await page
    .getByRole('region', { name: 'Plan controls' })
    .getByRole('button', { name: 'Run plan' })
    .click()
  await expect(page.getByRole('region', { name: 'Plan controls' })).toContainText('Plan running')
  const writes = [...host.state.controls]
  expect(writes).toEqual(['queue/start {}'])
  const readCore = async () => {
    const answers: Record<string, unknown> = {}
    for (const route of ['tasks', 'queue', 'escalations']) {
      const reply = await fetch(host.coreAddress + route, { headers: { cookie: host.coreCookie } })
      expect(reply.status, route).toBe(200)
      answers[route] = await reply.json()
    }
    return answers
  }
  const before = await readCore()
  await host.stopHost()
  await expect(fetch(host.address + '/api/snapshot')).rejects.toThrow()
  expect(await readCore()).toEqual(before)
  await host.restartHost()
  expect(await readCore()).toEqual(before)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Open Studio again' })).toBeVisible()
  expect(host.state.controls).toEqual(writes)
  expect(host.state.writes).toBe(0)
  expect(host.state.forwarded).toEqual([])
  expect(host.state.unauthorizedWrites).toBe(0)
})
