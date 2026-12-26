import { test, expect, type Page, type Route } from '@playwright/test'
import { fixture } from './fixture.ts'

let host: Awaited<ReturnType<typeof fixture>>

test.beforeEach(async () => {
  host = await fixture()
})
test.afterEach(() => host.close())

async function connect(page: Page, owner = true) {
  await page.goto(host.issueLink(owner))
  await expect(page.locator('h1')).toHaveText('Overview')
  await expect(page.locator('.source-menu:visible')).toHaveText(owner ? 'Live' : 'Read-only')
}

async function openTools(page: Page, tool: 'worktrees' | 'risk' | 'runs') {
  await connect(page)
  await page.goto(host.address + `/#page=Settings&technical=${tool}`)
  await expect(page.locator('h1')).toHaveText('Settings')
}

function tree(overrides: Record<string, unknown>) {
  return {
    head: 'abc123',
    isAgentWorktree: true,
    taskStatus: 'completed',
    mergeEligible: true,
    mergeBlockedReason: null,
    agent: null,
    provider: null,
    model: null,
    filesChanged: 2,
    aheadOfDev: 1,
    baseBranch: 'dev',
    gitError: null,
    state: 'ready',
    path: '/work/changelog',
    branch: 'agent/task-86',
    taskId: 'task-86',
    ...overrides,
  }
}

const readyTree = tree({})
const runningTree = tree({
  path: '/work/ids',
  branch: 'agent/task-87',
  taskId: 'task-87',
  taskStatus: 'in_progress',
  mergeEligible: false,
  state: 'working',
})

async function mockTrees(page: Page, worktrees: unknown[]) {
  await page.route('**/api/worktrees', (route) =>
    route.fulfill({ json: { ok: true, baseBranch: 'dev', worktrees } }),
  )
}

// A merge reply starts the job; each poll then answers with the job state under test.
async function mockMerge(page: Page, reply: { status?: number; body?: unknown }, job: unknown) {
  const posted: unknown[] = []
  await page.route('**/api/worktrees/action', async (route: Route) => {
    posted.push(route.request().postDataJSON())
    if (reply.status) return route.fulfill({ status: reply.status, body: 'Core is down' })
    return route.fulfill({ json: { ok: true, job: reply.body } })
  })
  await page.route(/\/api\/jobs\?/, (route) => route.fulfill({ json: { ok: true, job } }))
  return posted
}

test('the Technical area stays closed on arrival and Close tools returns to Overview', async ({
  page,
}) => {
  await connect(page)
  await page.keyboard.press('Control+,')
  await expect(page.locator('h1')).toHaveText('Settings')
  await expect(page.getByRole('button', { name: 'Close tools' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Open technical tools' }).click()
  await expect(page).toHaveURL(/#page=Settings&technical=list$/)
  await expect(page.getByRole('button', { name: /Worktrees/ })).toBeVisible()
  await page.getByRole('button', { name: 'Close tools' }).click()
  await expect(page.locator('h1')).toHaveText('Overview')
  await expect(page).toHaveURL(/#page=Overview$/)
})

test('an old Tasks worktrees link opens the worktree tool under Settings', async ({ page }) => {
  await connect(page)
  await page.goto(host.address + '/#page=Tasks&tasks=worktrees')
  await expect(page.locator('h1')).toHaveText('Settings')
  await expect(page.locator('#technical-tool-title')).toHaveText('Worktrees')
})

test('a tool address that is not built yet opens the Technical list', async ({ page }) => {
  await connect(page)
  await page.goto(host.address + '/#page=Settings&technical=not-a-tool')
  await expect(page.locator('h1')).toHaveText('Settings')
  await expect(page.locator('#technical-title')).toHaveText('Technical')
  await expect(page.getByRole('button', { name: /Worktrees/ })).toBeVisible()
})

test('a running task keeps Merge and Remove off and says why', async ({ page }) => {
  await mockTrees(page, [runningTree])
  await openTools(page, 'worktrees')
  await expect(page.getByText('Wait for the task to finish before merging.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Merge' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Remove' })).toBeDisabled()
})

test('merge runs as a job and reports the task once Core is done', async ({ page }) => {
  await mockTrees(page, [readyTree])
  const done = { state: 'done', result: { message: 'merged' } }
  const posted = await mockMerge(page, { body: { state: 'running' } }, done)
  await openTools(page, 'worktrees')
  await page.getByRole('button', { name: 'Merge' }).click()
  const dialog = page.getByRole('dialog', { name: 'Merge into main?' })
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await dialog.getByRole('button', { name: 'Merge' }).click()
  await expect(page.getByText('Merged “Write the changelog #86” into main.')).toBeVisible()
  expect(posted).toEqual([{ action: 'merge', taskId: 'task-86' }])
})

test('a merge that is still running says so and is not repeated', async ({ page }) => {
  await mockTrees(page, [readyTree])
  const posted = await mockMerge(page, { body: { state: 'running' } }, { state: 'running' })
  await openTools(page, 'worktrees')
  await page.getByRole('button', { name: 'Merge' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Merge' }).click()
  await expect(page.getByText('Merging into main…')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Merge' })).toBeDisabled()
  expect(posted).toHaveLength(1)
})

test('a failed merge shows Core’s reason', async ({ page }) => {
  await mockTrees(page, [readyTree])
  await mockMerge(
    page,
    { body: { state: 'running' } },
    { state: 'failed', message: 'These changes conflict with the main branch.' },
  )
  await openTools(page, 'worktrees')
  await page.getByRole('button', { name: 'Merge' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Merge' }).click()
  await expect(page.getByText('These changes conflict with the main branch.')).toBeVisible()
})

test('an unknown merge says to check the latest activity', async ({ page }) => {
  await mockTrees(page, [readyTree])
  await mockMerge(page, { body: { state: 'running' } }, { state: 'unknown' })
  await openTools(page, 'worktrees')
  await page.getByRole('button', { name: 'Merge' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Merge' }).click()
  await expect(page.getByText('Check the latest activity before trying again.')).toBeVisible()
})

test('a lost merge reply says to check the latest activity and is not repeated', async ({ page }) => {
  await mockTrees(page, [readyTree])
  const posted = await mockMerge(page, { status: 503 }, { state: 'unknown' })
  await openTools(page, 'worktrees')
  await page.getByRole('button', { name: 'Merge' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Merge' }).click()
  await expect(page.getByText('Check the latest activity before trying again.')).toBeVisible()
  expect(posted).toHaveLength(1)
})

test('Remove waits for the exact branch name and starts on Cancel', async ({ page }) => {
  await mockTrees(page, [readyTree])
  const posted: unknown[] = []
  await page.route('**/api/worktrees/action', (route) => {
    posted.push(route.request().postDataJSON())
    return route.fulfill({ json: { ok: true, message: 'remove task-86 done.' } })
  })
  await openTools(page, 'worktrees')
  await page.getByRole('button', { name: 'Remove' }).click()
  const dialog = page.getByRole('dialog', { name: 'Remove this worktree?' })
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  const confirm = dialog.getByRole('button', { name: 'Remove worktree' })
  await expect(confirm).toBeDisabled()
  await dialog.getByLabel('Type agent/task-86 to confirm').fill('agent/task-8')
  await expect(confirm).toBeDisabled()
  await dialog.getByLabel('Type agent/task-86 to confirm').fill('agent/task-86')
  await expect(confirm).toBeEnabled()
  await confirm.click()
  expect(posted).toEqual([{ action: 'remove', taskId: 'task-86' }])
  await expect(
    page.getByText('Removed the worktree and changes for “Write the changelog #86”.'),
  ).toBeVisible()
})

test('a failed worktree read offers Try again', async ({ page }) => {
  let reads = 0
  await page.route('**/api/worktrees', (route) => {
    reads++
    if (reads === 1) return route.fulfill({ status: 500, json: { ok: false, error: 'no' } })
    return route.fulfill({ json: { ok: true, baseBranch: 'dev', worktrees: [readyTree] } })
  })
  await openTools(page, 'worktrees')
  await expect(page.getByText('Couldn’t load worktrees.')).toBeVisible()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('Write the changelog').first()).toBeVisible()
})

test('an empty worktree list says none are available', async ({ page }) => {
  await mockTrees(page, [])
  await openTools(page, 'worktrees')
  await expect(page.getByText('No worktrees available')).toBeVisible()
})

test('offline shows the last update and changes are paused', async ({ page }) => {
  await openTools(page, 'worktrees')
  host.state.offline = true
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  const notice = page.getByRole('alert').filter({ hasText: 'Showing the last update' })
  await expect(notice).toContainText('Studio can’t reach nativ Core.')
  await expect(notice).toContainText('Changes are paused.')
})

test('changed files start with the highest risk and open the diff of one file', async ({ page }) => {
  await page.route('**/api/changes?*', (route) =>
    route.fulfill({
      json: {
        ok: true,
        taskId: 'task-87',
        scope: 'task',
        base: 'dev',
        files: [{ path: 'ids.ts', added: 1, removed: 1, status: 'M' }],
        diff: 'diff --git a/ids.ts b/ids.ts\n-oldId\n+checkedId\n',
        bookkeepingHidden: 0,
      },
    }),
  )
  await openTools(page, 'risk')
  await expect(page.getByText('Medium risk')).toBeVisible()
  await expect(page.getByText('No reason recorded for this file yet.')).toBeVisible()
  await page.getByRole('button', { name: 'View changes' }).click()
  await expect(page.getByText('+checkedId')).toBeVisible()
})

test('a file without a readable diff says Studio could not show it', async ({ page }) => {
  await openTools(page, 'risk')
  await page.getByRole('button', { name: 'View changes' }).click()
  await expect(page.getByText('Studio couldn’t show the changes for this file.')).toBeVisible()
})

test('runs open a sheet with a transcript, timeline and dependencies', async ({ page }) => {
  await openTools(page, 'runs')
  await page
    .getByRole('button', { name: /Validate worktree IDs/ })
    .first()
    .click()
  const sheet = page.getByRole('dialog', { name: /Validate worktree IDs/ })
  await expect(sheet.getByRole('tab', { name: 'Transcript' })).toBeVisible()
  await sheet.getByRole('tab', { name: 'Timeline' }).click()
  await expect(sheet.getByRole('list', { name: 'Run timeline' })).toContainText('Started')
  await sheet.getByRole('tab', { name: 'Dependencies' }).click()
  await expect(sheet.getByRole('tab', { name: 'Dependencies' })).toHaveAttribute('aria-selected', 'true')
})

test('the worktree tool fits a 320 px screen without sideways scrolling', async ({ page }) => {
  await mockTrees(page, [readyTree])
  await page.setViewportSize({ width: 320, height: 720 })
  await openTools(page, 'worktrees')
  await expect(page.getByRole('button', { name: 'Merge' })).toBeVisible()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  )
  expect(overflow).toBe(false)
})
