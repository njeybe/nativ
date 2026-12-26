import { test, expect, type Page, type Route } from '@playwright/test'
import { fixture, finishedActivity } from './fixture.ts'

let host: Awaited<ReturnType<typeof fixture>>

const sizes = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone 390 px', width: 390, height: 844 },
]

test.beforeEach(async () => {
  host = await fixture()
})
test.afterEach(() => host.close())

async function connect(page: Page, owner = true) {
  await page.goto(host.issueLink(owner))
  await expect(page.locator('h1')).toHaveText('Overview')
  await expect(page.locator('.source-menu:visible')).toHaveText(owner ? 'Live' : 'Read-only')
}

function nav(page: Page, name: string) {
  return page.getByRole('navigation').getByRole('button', { name })
}

async function openTools(page: Page, tool: string, owner = true) {
  await connect(page, owner)
  await page.goto(host.address + `/#page=Settings&technical=${tool}`)
  await expect(page.locator('h1')).toHaveText('Settings')
}

// The old Tasks → Flow address opens the runs tool; its Dependencies tab is the Flow.
async function openRunDependencies(page: Page, title: string) {
  await page.goto(host.address + '/#page=Settings&technical=runs')
  await page.getByRole('button', { name: new RegExp(title) }).first().click()
  const sheet = page.getByRole('dialog', { name: new RegExp(title) })
  await sheet.getByRole('tab', { name: 'Dependencies' }).click()
  return sheet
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
  await page.getByRole('button', { name: 'Technical' }).click()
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
  await expect(notice).toContainText('Studio can’t reach nativ on this computer.')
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
  await expect(page.getByText('Changes how the IDs are checked.')).toBeVisible()
  await expect(page.getByText('No reason recorded for this file yet.')).toHaveCount(0)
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

test('finished runs and criterion decisions stay in history after the future model changes', async ({
  page,
}) => {
  const activity = finishedActivity()
  const now = Date.now()
  const endedAt = new Date(now - 26 * 60000).toISOString()
  const finished = activity.lanes.find((lane) => lane.id === 'sensitive-done')
  const finishedRun = activity.events.find(
    (event) => event.kind === 'run' && event.lane.id === 'sensitive-done',
  )
  expect(finished).toBeTruthy()
  expect(finishedRun).toBeTruthy()
  // The finished run ends 26 minutes ago, inside the widest (30 minute) window.
  finished!.lastAt = endedAt
  finishedRun!.at = endedAt
  Object.assign(host.state, activity)
  await page.clock.setFixedTime(now)
  await connect(page)
  host.state.current = { provider: 'claude-cli', model: 'sonnet', effort: 'medium' }
  await page.reload()
  await page.goto(host.address + '/#page=Settings&technical=timeline')
  await expect(page.locator('.run-summary')).toContainText('2 running')
  await expect(page.locator('.timeline-row').first()).toContainText('Started')
  await expect(page.locator('.monitor-runs')).not.toContainText('Completed')
  await page.getByRole('button', { name: '30m' }).click()
  await expect(page.locator('.monitor-runs')).toContainText('Completed')
  await expect(page.locator('.monitor-runs')).toContainText('Aborted')
  await expect(page.locator('.monitor-runs')).toContainText('Stopped')
  await expect(page.locator('.run-state.Working')).toHaveCount(2)
  await page.getByRole('button', { name: /Write the changelog/ }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Technical details', { exact: true }).click()
  await expect(dialog).toContainText('Finished run')
  await expect(dialog).toContainText('gpt-4.1 · low')
  await expect(dialog.locator('dd').last()).toHaveText('sonnet')
  await expect(dialog).not.toContainText('Criterion decisions')
  await dialog.getByRole('tab', { name: 'Evidence' }).click()
  await expect(dialog).toContainText('Criterion AC-01 passed · Actor unknown')
  await expect(dialog).toContainText('Criterion AC-02 failed · Actor unknown')
  await expect(dialog).toContainText('Criterion AC-03 passed · Decided by Verifier')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // Opening a timeline row leaves for the Tasks inspector, so the timeline is opened again.
  await page.goto(host.address + '/#page=Settings&technical=timeline')
  await page.getByRole('button', { name: '30m' }).click()
  await page.getByRole('button', { name: /Aborted/ }).click()
  await expect(page.getByRole('dialog')).toContainText('Not reported')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await nav(page, 'Tasks').click()
  await page.getByRole('searchbox').fill('gpt-4.1')
  await expect(page.locator('.task-row')).toHaveCount(1)
  await expect(page.locator('.task-row')).toContainText('Finished')
  await page.getByRole('searchbox').fill('gpt-5.2')
  await expect(page.locator('.task-row')).toHaveCount(2)
  await expect(page.locator('body')).not.toContainText(/sensitive-|cli:/)
})

test('Tasks keeps the selected milestone, filters and task focus across views', async ({
  page,
}) => {
  await connect(page)
  // The milestone is chosen by address; the board itself no longer has a milestone control.
  await page.goto(host.address + '/#page=Tasks&milestone=m3')
  await page.getByRole('button', { name: 'Paused', exact: true }).click()
  await page.getByRole('searchbox').fill('pairing')
  await expect(page).toHaveURL(/filter=Blocked&milestone=m3/)
  await page.keyboard.press('Control+,')
  await expect(page.locator('h1')).toHaveText('Settings')
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page).toHaveURL(/milestone=m3/)
  await expect(page.getByRole('button', { name: 'Paused', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('searchbox')).toHaveValue('pairing')
  const task = page.locator('.tasks').getByRole('button').first()
  await task.click()
  await expect(page.getByRole('dialog')).toHaveAccessibleName('No plain description yet')
  await expect(page).toHaveURL(/task=task-91/)
  await page.keyboard.press('Escape')
  await expect(task).toBeFocused()
  await expect(page).toHaveURL(/milestone=m3/)
  await expect(task).toBeVisible()
})

test('Flow links a waiting task to its prerequisite and opens either in the inspector', async ({
  page,
}) => {
  await connect(page)
  for (const title of ['Validate worktree IDs', 'Add dev link CLI']) {
    const sheet = await openRunDependencies(page, 'Validate worktree IDs')
    const group = sheet.getByRole('region', { name: 'Waiting on Validate worktree IDs' })
    await expect(group.getByRole('button')).toHaveCount(2)
    await group.getByRole('button', { name: new RegExp(title) }).click()
    await expect(page.getByRole('dialog')).toHaveAccessibleName('No plain description yet')
    await page.getByRole('dialog').getByText('Technical details', { exact: true }).click()
    await expect(page.getByRole('dialog')).toContainText(title)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
})

test('worktrees open task changes or the running transcript without loading raw logs', async ({
  page,
}) => {
  await openTools(page, 'worktrees')
  const dialog = page.getByRole('dialog')
  const changelog = page.locator('.technical-row', { hasText: 'Write the changelog' })
  await changelog.getByRole('button', { name: 'Changes' }).click()
  await expect(dialog).toContainText('+branch notes')
  expect(host.state.detailReads).toContain('worktrees/diff?branch=agent%2Ftask-86')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const running = page.locator('.technical-row', { hasText: 'Validate worktree IDs' })
  await running.getByRole('button', { name: 'Transcript' }).click()
  await expect(dialog).toHaveAccessibleName('Validate worktree IDs #87')
  await expect(dialog.getByRole('tab', { name: 'Transcript' })).toHaveAttribute('aria-selected', 'true')
  await expect(dialog).toContainText('Checking IDs')
  await expect(dialog.getByRole('switch', { name: 'Raw log' })).not.toBeChecked()
  expect(host.state.detailReads.some((path) => path.startsWith('tasks/logs'))).toBe(false)
})

test('a branch-only worktree loads its own changes and can retry in place', async ({ page }) => {
  await openTools(page, 'worktrees')
  host.state.failing.add('worktrees/diff')
  const row = page.locator('.technical-row', { hasText: 'feature/notes' })
  await row.getByRole('button', { name: 'Changes' }).click()
  const dialog = page.getByRole('dialog', { name: 'feature/notes' })
  await expect(dialog.getByRole('alert')).toContainText('Could not load changes')
  host.state.failing.clear()
  await dialog.getByRole('button', { name: 'Retry' }).click()
  await expect(dialog).toContainText('1 file changed on this branch.')
  await expect(dialog).toContainText('+branch notes')
  expect(host.state.detailReads.at(-1)).toBe('worktrees/diff?branch=feature%2Fnotes')
  await page.keyboard.press('Escape')
  await expect(row.getByRole('button', { name: 'Changes' })).toBeFocused()
})

test('each Tasks deep link restores its tab and focused task on reload', async ({ page }) => {
  await connect(page)
  const tools = { board: undefined, flow: 'Transcripts and raw logs', worktrees: 'Worktrees' }
  for (const [name, tool] of Object.entries(tools)) {
    const params = 'tasks=' + name + '&milestone=m2&task=task-87&tab=checks'
    await page.goto(host.address + '/#page=Tasks&' + params)
    await page.reload()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toHaveAccessibleName('No plain description yet')
    await expect(dialog.getByRole('tab', { name: 'Checks' })).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    if (tool) await expect(page.locator('#technical-tool-title')).toHaveText(tool)
    else await expect(page).toHaveURL(/milestone=m2/)
  }
})

test('Agents hides Manage from viewers', async ({ page }) => {
  await openTools(page, 'timeline', false)
  await expect(page.locator('.next-models')).toBeVisible()
  await expect(page.locator('.next-models').getByRole('button', { name: /Manage/ })).toHaveCount(0)
})

test('phone owners can find Add task guidance under Technical', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await openTools(page, 'add')
  const add = page.getByRole('button', { name: 'Add task' })
  await add.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('architect')
  await expect(dialog).toContainText('terminal')
  await expect(dialog.locator('code')).toHaveText('nativ task add "Task title"')
  await dialog.getByRole('button', { name: 'Copy command' }).click()
  await expect(dialog.getByRole('status')).toContainText(/Command copied|copy it manually/)
  await page.keyboard.press('Escape')
  await expect(add).toBeFocused()
})

test('Agents bars follow each window and keep the legend note', async ({ page }) => {
  Object.assign(host.state, finishedActivity())
  // Pinned after the run times are made, so a run that started 15 minutes ago never lands ahead.
  await page.clock.setFixedTime(Date.now())
  await openTools(page, 'timeline')
  const bar = page.locator('.timeline-row').filter({ hasText: 'Stopped' }).locator('.time-bar')
  const leftIn = async (window: string) => {
    await page.getByRole('button', { name: window, exact: true }).click()
    return bar.evaluate((el) => (el as HTMLElement).style.left)
  }
  const fifteen = await leftIn('15m')
  const thirty = await leftIn('30m')
  expect(parseFloat(fifteen)).toBe(0)
  expect(parseFloat(thirty)).toBeGreaterThan(40)
  await expect(page.locator('.timeline-row').filter({ hasText: 'Stopped' })).toContainText('Ended')
  const label = page.locator('.time-axis time').first()
  const box = await label.boundingBox()
  expect(box!.height).toBeLessThan(30)
  await expect(page.locator('.time-key')).toContainText('Start to last report')
  await expect(page.locator('.time-key')).toContainText('A bar includes any pauses')
})

for (const size of sizes) {
  test(`Agents rows put the icon left of three stacked lines at ${size.name}`, async ({ page }) => {
    Object.assign(host.state, finishedActivity())
    await page.setViewportSize({ width: size.width, height: size.height })
    await openTools(page, 'timeline')
    const rows = page.locator('.timeline-row .run-identity')
    await expect(rows.first()).toBeVisible()
    for (const row of await rows.all()) {
      const icon = (await row.locator('.mark').boundingBox())!
      const lines = await row.locator('.run-text > *').all()
      expect(lines).toHaveLength(3)
      const boxes = await Promise.all(lines.map((line) => line.boundingBox()))
      for (const box of boxes) {
        expect(box!.x).toBeGreaterThanOrEqual(icon.x + icon.width)
        expect(box!.x).toBeCloseTo(boxes[0]!.x, 0)
      }
      expect(boxes[1]!.y).toBeGreaterThan(boxes[0]!.y)
      expect(boxes[2]!.y).toBeGreaterThan(boxes[1]!.y)
    }
    const card = (await page.locator('.monitor-runs').boundingBox())!
    const note = (await page.locator('.time-key p').boundingBox())!
    expect(note.y + note.height).toBeLessThan(card.y + card.height - 8)
  })
}

test('Worktrees is project-wide and explains viewer access without a private read', async ({
  page,
}) => {
  await openTools(page, 'worktrees')
  await expect(page.locator('.technical-row')).toHaveCount(3)
  const ownerReads = host.state.detailReads.length
  await page.context().clearCookies()
  await openTools(page, 'worktrees', false)
  await expect(
    page.getByText('Read-only. To change worktrees, run nativ studio in a terminal.'),
  ).toBeVisible()
  expect(host.state.detailReads.slice(ownerReads).some((path) => path.startsWith('worktrees'))).toBe(
    false,
  )
})

test('Flow keeps the prerequisite when only the waiting task matches the search', async ({
  page,
}) => {
  // Only the waiting task has a run, so its Flow must still show the prerequisite above it.
  host.state.lanes.push({
    id: 'waiting-90',
    kind: 'subagent',
    status: 'active',
    role: 'backend',
    task: { id: 'task-90' },
    model: 'gpt-5.2',
    effort: 'high',
    startedAt: new Date().toISOString(),
    lastAt: new Date().toISOString(),
    last: { text: 'raw tool output' },
  })
  await connect(page)
  const sheet = await openRunDependencies(page, 'Add dev link CLI')
  const group = sheet.getByRole('region', { name: 'Waiting on Validate worktree IDs' })
  await expect(group).toContainText('task-87')
  await expect(group).toContainText('task-90')
})
