import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { PROJECT_SETTINGS } from '../src/live/project-settings.ts'
import { fixture, finishedActivity } from './fixture.ts'

const settingsShots = fileURLToPath(new URL('../test-results/settings/', import.meta.url))
mkdirSync(settingsShots, { recursive: true })

let host: Awaited<ReturnType<typeof fixture>>

test.beforeEach(async () => {
  host = await fixture()
})
test.afterEach(() => host.close())

async function connect(page: Page, owner = false) {
  await page.goto(host.issueLink(owner))
  await expect(page.locator('h1')).toHaveText('Overview')
  await expect(page.locator('.source-menu:visible')).toHaveText(owner ? 'Live' : 'Read-only')
}

function nav(page: Page, name: string) {
  return page.getByRole('navigation').getByRole('button', { name })
}

test('live progress refreshes, reports changes since the last visit and separates retries from owner requests', async ({
  page,
}) => {
  await connect(page)
  await expect(page.locator('.check-in')).toContainText('No decisions waiting')
  await expect(page.locator('.progress')).toContainText('1 of 5 done')
  await expect(page.locator('.warning')).toContainText('Three checks timed out')
  host.state.tasks[1].status = 'completed'
  host.state.escalations[0].classification = 'REQUIRE_HUMAN_DECISION'
  await page.reload()
  await expect(page.locator('.since')).toContainText('1 completed · 1 new request')
  const requests = page.getByRole('region', { name: 'Needs you' })
  await page.getByRole('button', { name: 'Review request' }).click()
  await expect(requests).toContainText('Review on this computer')
  await expect(page.getByRole('button', { name: /Approve|Reject/ })).toHaveCount(0)
  await requests.locator('.decision-row').first().click()
  await requests.locator('details.technical summary').click()
  await requests.getByRole('button', { name: /Stabilize worker tests/ }).click()
  await expect(page.getByRole('dialog')).toContainText('Why it’s blocked')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(requests.locator('.decision-card')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(requests.locator('.decision-row')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(requests).toHaveCount(0)
  host.state.escalations[0].status = 'resolved'
  await expect(page.locator('.check-in')).toContainText('No decisions waiting', { timeout: 10000 })
  await nav(page, 'Activity').click()
  await expect(page.locator('.activity')).toContainText('Retrying')
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('searchbox')).toBeFocused()
  await page.getByRole('searchbox').fill('Retrying')
  await expect(page.locator('.activity .event-row')).toHaveCount(1)
  await page.getByRole('searchbox').fill('')
  await nav(page, 'Tasks').click()
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('searchbox')).toBeFocused()
  await page.getByRole('searchbox').fill('90')
  await expect(page.locator('.tasks .line')).toHaveCount(1)
  await expect(page.locator('.tasks .line')).toContainText('Waiting on task-87')
})

test('other pages and the decision list keep their own page title', async ({ page }) => {
  await connect(page)
  await nav(page, 'Tasks').click()
  await expect(page.locator('h1')).toHaveText('Tasks')
  await nav(page, 'Activity').click()
  await expect(page.locator('h1')).toHaveText('Activity')
  await nav(page, 'Overview').click()
  await page.locator('.request-link').click()
  await expect(page.getByRole('region', { name: 'Needs you' })).toBeVisible()
  await expect(page.locator('h1')).toHaveText('Overview')
})

test('owner saves through Core and the current run keeps its original model', async ({ page }) => {
  await connect(page, true)
  await nav(page, 'Models').click()
  await page
    .locator('.models')
    .getByRole('button', { name: /Backend/ })
    .click()
  await expect(page.getByRole('dialog')).toContainText('Also affects Backend')
  const models = page.getByLabel('Provider and model')
  await expect(models.locator('option')).toHaveCount(2)
  await models.selectOption({ label: 'claude-cli · sonnet' })
  await page.getByLabel('Reasoning effort').selectOption('medium')
  await page.getByRole('button', { name: 'Save for future runs' }).click()
  await expect(page.getByRole('status')).toContainText('Worker will use sonnet')
  await nav(page, 'Agents').click()
  await page.locator('.timeline-row').filter({ hasText: 'Backend' }).click()
  await expect(page.locator('dd')).toHaveText(['gpt-5.2 · high', 'sonnet'])
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await nav(page, 'Tasks').click()
  await page.getByRole('searchbox').fill('sonnet')
  await expect(page.locator('.tasks .line')).toHaveCount(1)
  await expect(page.locator('.tasks .line')).toContainText('task-90')
  await page.getByRole('searchbox').fill('gpt-5.2')
  await expect(page.locator('.tasks .line')).toHaveCount(2)
  expect(host.state.writes).toBe(1)
  expect(host.state.current.effort).toBe('medium')
  expect(host.state.unauthorizedWrites).toBe(0)
})

test('a lost reply is reconciled without a second save', async ({ page }) => {
  await connect(page, true)
  await nav(page, 'Models').click()
  await page
    .locator('.models')
    .getByRole('button', { name: /Backend/ })
    .click()
  await page.getByLabel('Provider and model').selectOption({ label: 'claude-cli · sonnet' })
  host.state.lostResponse = true
  await page.getByRole('button', { name: 'Save for future runs' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save for future runs' })).toBeDisabled()
  expect(host.state.writes).toBe(1)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Backend/ })).toContainText('sonnet')
})

test('the progress ring has 80 ticks and the phone header keeps its counts on one line', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await connect(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(page.locator('.release-chart path')).toHaveCount(80)
  await page.setViewportSize({ width: 320, height: 700 })
  const compact = page.locator('.release-panel .release-compact')
  const box = await compact.boundingBox()
  const parts = await compact.locator('span, b').evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect()
      return r.y + r.height / 2
    }),
  )
  expect(box).not.toBeNull()
  expect(Math.max(...parts) - Math.min(...parts)).toBeLessThan(3)
})

test('when Core is asleep snapshots stay readable,writes stop and revocation clears the sign-in', async ({
  page,
}) => {
  await connect(page, true)
  host.state.offline = true
  await page.getByRole('button', { name: 'Refresh project' }).click()
  await expect(page.getByRole('status')).toContainText('Studio can’t reach nativ Core.')
  await expect(page.locator('.project-stamp:visible')).toContainText('Saved')
  await nav(page, 'Models').click()
  await page.getByRole('button', { name: /Backend/ }).click()
  await expect(page.getByRole('dialog')).toContainText('Reconnect to change models')
  await expect(page.getByRole('button', { name: 'Save for future runs' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  host.state.offline = false
  host.sessions.clear()
  await page.getByRole('button', { name: 'Refresh project' }).click()
  await expect(page.locator('h1')).toHaveText('Open Studio again')
  expect(await page.evaluate(() => localStorage.getItem('nativ-studio.live.snapshot.v1'))).toBeNull()
})

test('a fresh sign-in never shows another project, even offline, and keeps appearance', async ({
  page,
}) => {
  await connect(page)
  await expect(page.locator('.project-stamp:visible')).toContainText('nativ')
  await page.evaluate(() => localStorage.setItem('nativ-studio.appearance.test', 'kept'))
  host.state.offline = true
  await page.goto(host.address + '/?opened=1&keep=2#section')
  await expect(page.locator('.project-stamp')).toHaveCount(0)
  await expect(page.locator('body')).toContainText('Studio can’t reach nativ Core.')
  const address = new URL(page.url())
  expect(address.searchParams.has('opened')).toBe(false)
  expect(address.searchParams.get('keep')).toBe('2')
  expect(address.hash).toBe('#section')
  expect(await page.evaluate(() => localStorage.getItem('nativ-studio.live.snapshot.v1'))).toBeNull()
  expect(await page.evaluate(() => localStorage.getItem('nativ-studio.appearance.test'))).toBe('kept')
})

test('a reload without opened=1 still shows the saved snapshot offline', async ({ page }) => {
  await connect(page)
  host.state.offline = true
  await page.reload()
  await expect(page.locator('.project-stamp:visible')).toContainText('Saved')
  await expect(page.locator('.project-stamp:visible')).toContainText('nativ')
})

test('live layouts stay in bounds and expose labeled controls', async ({ page }) => {
  await connect(page)
  for (const width of [1440, 820, 390, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 860 })
    for (const name of ['Overview', 'Agents', 'Tasks', 'Activity', 'Models']) {
      await nav(page, name).click()
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        name + ' at ' + width,
      ).toBe(true)
      if (width === 390) {
        const { violations } = await new AxeBuilder({ page }).analyze()
        expect
          .soft(
            violations
              .filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))
              .map((v) => [v.id, v.nodes.map((n) => n.target)]),
            name,
          )
          .toEqual([])
      }
    }
  }
  await page.getByRole('button', { name: /Backend/ }).click()
  await expect(page.getByRole('dialog')).toContainText('Read-only')
  await expect(page.locator('dialog select')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.locator('.source-menu:visible').click()
  await expect(page.getByLabel('Demo state')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0)
})

async function openReview(page: Page) {
  await nav(page, 'Tasks').click()
  await page.getByRole('button', { name: /Show escalation notes/ }).click()
  await page.getByRole('tab', { name: 'Evidence' }).click()
}

function signal(page: Page, name: 'online' | 'offline') {
  return page.evaluate((type) => window.dispatchEvent(new Event(type)), name)
}

test('viewers and disconnected owners are told why review is unavailable and nothing is fetched', async ({
  page,
}) => {
  await connect(page)
  await openReview(page)
  await expect(page.getByRole('dialog')).toContainText(
    'Read-only. To review evidence, run nativ studio in a terminal.',
  )
  await expect(page.getByRole('button', { name: /^(Pass|Fail)$/ })).toHaveCount(0)
  expect(host.state.proofReads).toBe(0)
})

test('an owner decides stale manual evidence while stale automated checks only ask for a rerun', async ({
  page,
}) => {
  await connect(page, true)
  await openReview(page)
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('The evidence changed. Decide again.')
  await expect(dialog).toContainText('Run the check again for current evidence.')
  await expect(dialog.getByRole('button', { name: 'Pass' })).toHaveCount(1)
  await expect(dialog.getByRole('button', { name: 'Fail' })).toHaveCount(1)
  await dialog.getByLabel('Note (optional)').fill('Looks right')
  await dialog.getByRole('button', { name: 'Pass' }).click()
  await expect(dialog.locator('[data-outcome="passed"]')).toHaveCount(1)
  await expect(dialog.getByRole('button', { name: 'Pass' })).toHaveCount(0)
  expect(host.state.decisions).toEqual([
    { task: 'task-88', criterion: 'AC-01', result: 'pass', note: 'Looks right' },
  ])
})

test('review closes when connectivity or owner access is lost and reloads evidence on return', async ({
  page,
}) => {
  const writes: string[] = []
  page.on('request', (r) => r.method() === 'POST' && writes.push(r.url()))
  await connect(page, true)
  await openReview(page)
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'Pass' })).toBeVisible()
  const reads = host.state.proofReads

  host.state.offline = true
  await signal(page, 'offline')
  await expect(dialog).toContainText('Reconnect to review evidence')
  await expect(dialog.getByRole('button', { name: /^(Pass|Fail)$/ })).toHaveCount(0)
  host.state.proof.criteria[0].text = 'Owners can pass changed evidence'
  host.state.offline = false
  await signal(page, 'online')
  await expect(dialog).toContainText('Owners can pass changed evidence')
  await expect(dialog.getByRole('button', { name: 'Pass' })).toBeVisible()
  expect(host.state.proofReads).toBeGreaterThan(reads)

  host.state.human = false
  await signal(page, 'online')
  await expect(dialog).toContainText('Read-only. To review evidence, run nativ studio in a terminal.')
  await expect(dialog.getByRole('button', { name: /^(Pass|Fail)$/ })).toHaveCount(0)
  const lost = host.state.proofReads
  host.state.human = true
  await signal(page, 'online')
  await expect(dialog.getByRole('button', { name: 'Pass' })).toBeVisible()
  expect(host.state.proofReads).toBeGreaterThan(lost)
  expect(host.state.decisions).toHaveLength(0)
  expect(writes.filter((url) => url.includes('/api/proofs/decide'))).toHaveLength(0)
})

test('Blocked tasks opens every milestone filtered to Blocked and keeps its scope through details', async ({
  page,
}) => {
  await connect(page)
  await expect(page.locator('.warning')).toContainText('2 blocked tasks')
  await page.locator('.warning').click()
  await expect(page.getByLabel('Milestone')).toHaveValue('')
  await expect(page.getByLabel('Filter tasks')).toHaveValue('Blocked')
  await expect(page.locator('.tasks .line')).toHaveCount(2)
  await page.getByRole('searchbox').fill('pairing')
  await page.locator('.tasks .line').click()
  await expect(page.getByRole('dialog')).toContainText('Migrate pairing store')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByLabel('Milestone')).toHaveValue('')
  await expect(page.getByLabel('Filter tasks')).toHaveValue('Blocked')
  await expect(page.getByRole('searchbox')).toHaveValue('pairing')
  await expect(page.locator('.tasks .line')).toHaveCount(1)
})

test('Up next opens Queued for the active milestone only and progress keeps that scope', async ({
  page,
}) => {
  host.state.tasks[2].status = 'completed'
  host.state.later[0].status = 'pending'
  await connect(page)
  await page.getByRole('tab', { name: /Up next/ }).click()
  await expect(page.getByRole('tab', { name: /Up next/ })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.work-feed')).toContainText('Add dev link CLI')
  await page.getByRole('button', { name: 'View all queued tasks' }).click()
  await expect(page.getByLabel('Milestone')).toHaveValue('m2')
  await expect(page.getByLabel('Filter tasks')).toHaveValue('Queued')
  await expect(page.locator('.tasks .line')).toHaveCount(1)
  await expect(page.locator('.tasks')).toContainText('Add dev link CLI')
  await expect(page.locator('.tasks')).not.toContainText('Migrate pairing store')
  await page.locator('.tasks .line').click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByLabel('Milestone')).toHaveValue('m2')
  await expect(page.getByLabel('Filter tasks')).toHaveValue('Queued')

  await nav(page, 'Overview').click()
  await page.locator('.progress .totals .Done').click()
  await expect(page.getByLabel('Milestone')).toHaveValue('m2')
  await expect(page.getByLabel('Filter tasks')).toHaveValue('Done')
})

test('ordinary Tasks navigation starts with the active milestone and every status', async ({ page }) => {
  await connect(page)
  await nav(page, 'Tasks').click()
  await expect(page.getByLabel('Milestone')).toHaveValue('m2')
  await expect(page.getByLabel('Filter tasks')).toHaveValue('All')
  await expect(page.locator('.tasks')).not.toContainText('Migrate pairing store')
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
  await connect(page, true)
  host.state.current = { provider: 'claude-cli', model: 'sonnet', effort: 'medium' }
  await page.reload()
  await expect(page.locator('.source-menu:visible')).toHaveText('Live')
  await nav(page, 'Agents').click()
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
  await page.getByRole('button', { name: /Aborted/ }).click()
  await expect(dialog).toContainText('Not reported')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await nav(page, 'Tasks').click()
  await page.getByRole('searchbox').fill('gpt-4.1')
  await expect(page.locator('.tasks .line')).toHaveCount(1)
  await expect(page.locator('.tasks .line')).toContainText('task-86')
  await page.getByRole('searchbox').fill('gpt-5.2')
  await expect(page.locator('.tasks .line')).toHaveCount(2)
  await nav(page, 'Activity').click()
  await expect(page.locator('.activity')).toContainText('Criterion AC-02 failed')
  await expect(page.locator('.activity')).toContainText('Actor unknown')
  await expect(page.locator('body')).not.toContainText(/sensitive-|cli:/)
})

test('Activity keeps the chart, agent counts and feed in agreement', async ({ page }) => {
  await connect(page)
  await nav(page, 'Activity').click()
  const rows = page.locator('.activity [role=tabpanel] .event-row')
  const total = await rows.count()
  expect(total).toBeGreaterThan(2)
  await expect(page.getByRole('tab', { name: /^All/ })).toContainText(String(total))
  await page.getByRole('tab', { name: /^Failures/ }).click()
  const failed = await rows.count()
  expect(failed).toBeGreaterThan(0)
  expect(failed).toBeLessThan(total)
  for (const text of await rows.allInnerTexts()) expect(text).toMatch(/Check failed|failed/)
  await page.getByRole('tab', { name: /^All/ }).click()
  const backend = page.locator('.agent-filter .facet', { hasText: 'Backend' })
  const count = Number(await backend.locator('span').last().innerText())
  await backend.click()
  await expect(rows).toHaveCount(count)
  await page.locator('.agent-filter').getByRole('button', { name: 'Clear' }).click()
  await expect(rows).toHaveCount(total)
  await page.getByRole('searchbox').fill('no such event')
  await expect(page.locator('.activity')).toContainText('No matching events')
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(rows).toHaveCount(total)
  const bar = page.locator('.event-bar:not(:disabled)').last()
  const label = (await bar.getAttribute('aria-label')) ?? ''
  await bar.click()
  await expect(rows).toHaveCount(Number(/· (\d+) event/.exec(label)?.[1]))
  await page.getByRole('button', { name: 'Clear time filter' }).click()
  await expect(rows).toHaveCount(total)
})

test('an unmatched decision stays in the badge and inbox while history stays separate', async ({
  page,
}) => {
  const at = new Date().toISOString()
  host.state.learnings.push({
    id: 'les-2',
    status: 'rejected',
    insight: 'Old.',
    createdAt: at,
    decidedAt: at,
    seen: 'x',
  })
  await connect(page)
  const badge = page.locator('.check-in strong')
  const dialog = page.getByRole('region', { name: 'Needs you' })
  await expect(badge).toHaveText('0')
  await page.locator('.request-link').click()
  await expect(dialog).toContainText('No decisions waiting')
  await dialog.getByRole('button', { name: 'Past decisions' }).press('Enter')
  await expect(dialog).toContainText('lesson/les-2 · Rejected')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  Object.assign(host.state.escalations[0], {
    taskId: 'task-999',
    classification: 'REQUIRE_HUMAN_DECISION',
  })
  await page.reload()
  await expect(badge).toHaveText('1')
  await expect(badge).toHaveAttribute('title', 'No matching task')
  await expect(page.locator('.since')).toContainText('1 new request')
  const review = page.locator('.request-link')
  await review.press('Enter')
  await expect(dialog.locator('.decision-row')).toHaveCount(1)
  await expect(dialog).toContainText('No matching task')
  await dialog.locator('.decision-row').first().click()
  await expect(dialog).toContainText('The proposed change needs owner review.')
  await expect(dialog).toContainText('Task task-999 stays blocked')
  await expect(dialog).toContainText('Review on this computer')
  await expect(dialog).not.toContainText('No decisions waiting')
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 640 })
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(dialog.locator('.decision-row').first()).toBeFocused()
})

function ownerRequest() {
  Object.assign(host.state.escalations[0], {
    classification: 'REQUIRE_HUMAN_DECISION',
    type: 'dependency_conflict',
    summary: 'Use the older package.',
  })
}

function proposedChanges() {
  const proposal = { status: 'proposed', createdAt: new Date().toISOString(), seen: 'original' }
  host.state.learnings.push({ ...proposal, id: 'learn-1', insight: 'Run the focused test first.' })
  const plan = { ...proposal, taskId: 'task-90', reason: 'Update the plan.' }
  host.state.changes.push(
    { ...plan, id: 'pc-1', change: { notes: 'Check the link.' } },
    { ...plan, id: 'pc-2', change: { addDependencies: ['task-87'] } },
    { ...plan, id: 'pc-3', change: { addTargetFiles: ['src/a.ts'] } },
  )
}

const outcomes = [
  ['Continue', 'Approval recorded', 'task-89 is waiting'],
  ['Wait', 'Rejection recorded', 'task-89 is still blocked'],
] as const

for (const [choice, recorded, state] of outcomes) {
  test(choice + ' records a decision separately from the task state', async ({ page }) => {
    ownerRequest()
    await connect(page, true)
    await page.locator('.request-link').click()
    const dialog = page.getByRole('region', { name: 'Needs you' })
    const row = dialog.locator('.decision-row').first()
    await row.press('Enter')
    await expect(dialog).toContainText('Use the older package.')
    await page.keyboard.press('Escape')
    await expect(row).toBeFocused()
    await row.click()
    await dialog.getByRole('button', { name: choice, exact: true }).click()
    await expect(dialog).toContainText(recorded)
    await expect(dialog).toContainText(state)
    await expect(dialog).toContainText('No decisions waiting')
    expect(host.state.forwarded).toEqual(['escalations/resolve'])
  })
}

test('a high-risk decision asks for confirmation that starts on Cancel', async ({ page }) => {
  ownerRequest()
  host.state.risk = 'high'
  await connect(page, true)
  await page.locator('.request-link').click()
  const dialog = page.getByRole('region', { name: 'Needs you' })
  await dialog.locator('.decision-row').first().click()
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
  expect(host.state.forwarded).toEqual([])
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click()
  await dialog.getByRole('button', { name: /Confirm/ }).click()
  await expect(dialog).toContainText('Approval recorded')
  expect(host.state.forwarded).toEqual(['escalations/resolve'])
})

test('only the detailed low-risk list allows selection and a batch can be undone', async ({ page }) => {
  proposedChanges()
  host.state.escalations[0].classification = 'REQUIRE_HUMAN_DECISION'
  await page.setViewportSize({ width: 320, height: 640 })
  await connect(page, true)
  await page.locator('.request-link').click()
  const dialog = page.getByRole('region', { name: 'Needs you' })
  await expect(dialog).toContainText('Review on this computer')
  await expect(dialog.locator('.decision-row')).toHaveCount(5)
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: /Approve/ })).toHaveCount(0)
  await dialog.getByRole('button', { name: /Review low-risk/ }).click()
  await expect(dialog).toContainText('Add dependencies: task-87')
  await expect(dialog).not.toContainText('src/a.ts')
  const boxes = dialog.getByRole('checkbox')
  await expect(boxes).toHaveCount(3)
  for (const box of await boxes.all()) await box.check()
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await dialog.getByRole('button', { name: /Approve selected/ }).click()
  await dialog.getByRole('button', { name: /Confirm approval/ }).click()
  await dialog.getByRole('button', { name: 'Undo' }).click()
  await expect(dialog).toContainText('3 reverted')
  await expect(dialog.locator('.decision-row')).toHaveCount(5)
  expect(host.state.forwarded).toEqual(['review/bulk', 'review/bulk/undo'])
})

for (const owner of [false, true]) {
  test((owner ? 'offline owners' : 'viewers') + ' have no decision actions', async ({ page }) => {
    proposedChanges()
    await connect(page, owner)
    await page.locator('.request-link').click()
    if (owner) {
      host.state.offline = true
      await signal(page, 'offline')
      await expect(page.getByRole('region', { name: 'Needs you' })).toContainText('Last update')
    }
    const dialog = page.getByRole('region', { name: 'Needs you' })
    await dialog.locator('.decision-row').first().click()
    await expect(dialog).toContainText('Check the link.')
    await expect(dialog.locator('.decision-row:enabled')).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: /Continue|Wait|Approve|Reject|Undo/ })).toHaveCount(
      0,
    )
    expect(host.state.forwarded).toEqual([])
  })
}

test('a lost approval reply triggers a fresh read without replaying the write', async ({ page }) => {
  ownerRequest()
  await connect(page, true)
  await page.locator('.request-link').click()
  const dialog = page.getByRole('region', { name: 'Needs you' })
  await dialog.locator('.decision-row').first().click()
  host.state.lostResponse = true
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('Reply lost')
  await expect(dialog).toContainText('No decisions waiting')
  expect(host.state.forwarded).toEqual(['escalations/resolve'])
})

test('shared plan controls follow the queue and confirm each stop separately', async ({ page }) => {
  await connect(page, true)
  const area = page.getByRole('region', { name: 'Plan controls' })
  const button = (name: string) => area.getByRole('button', { name, exact: true })
  const actions = button('Plan actions')
  const dialog = page.getByRole('dialog')
  await actions.click()
  await expect(button('Stop plan')).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(button('Stop plan')).toHaveCount(0)
  await button('Run plan').click()
  await expect(area).toContainText('Plan running')
  await nav(page, 'Agents').click()
  await expect(page.getByRole('button', { name: /Pause/ })).toHaveCount(1)
  await page.locator('.timeline-row').filter({ hasText: 'Backend' }).click()
  await expect(dialog.getByRole('button', { name: /Pause|Stop|Claim|Run task/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await button('Pause plan').click()
  await expect(area).toContainText('Plan paused')
  await button('Resume plan').click()
  await expect(area).toContainText('Plan running')
  await actions.click()
  await button('Stop chat agents').click()
  await expect(dialog).toContainText('plan and background runners keep running')
  await page.keyboard.press('Escape')
  await expect(actions).toBeFocused()
  expect(host.state.controls).toHaveLength(3)
  await actions.click()
  await button('Stop chat agents').click()
  await dialog.getByRole('button', { name: 'Stop chat agents' }).click()
  await expect(area).toContainText('Stop requested for chat agents')
  await actions.click()
  await button('Stop plan').click()
  await expect(dialog).toContainText('Chat agents and independent background runners keep running')
  expect(host.state.controls).toHaveLength(4)
  await dialog.getByRole('button', { name: 'Stop plan' }).click()
  await expect(area).toContainText('Plan stopping')
  await expect(button('Run plan')).toHaveCount(0)
  await actions.click()
  await expect(button('Stop plan')).toBeDisabled()
  expect(host.state.controls).toEqual([
    'queue/start {}',
    'queue/pause {"resume":false}',
    'queue/pause {"resume":true}',
    'stop {}',
    'queue/stop {}',
  ])
})

for (const width of [1440, 390]) {
  test('plan state stays on one line in one pill at ' + width + ' px', async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await connect(page, true)
    const area = page.getByRole('region', { name: 'Plan controls' })
    const label = area.getByText(/^Plan (idle|running)$/)
    const pill = area.locator('.plan-pill')
    await expect(label).toHaveText('Plan idle')
    expect((await label.boundingBox())!.height).toBeLessThan(24)
    expect((await pill.boundingBox())!.height).toBeLessThan(50)
    if (width > 1160) {
      await area.getByRole('button', { name: 'Run plan', exact: true }).click()
    } else {
      await area.getByRole('button', { name: /Plan idle/ }).click()
      await page.getByRole('button', { name: 'Run plan', exact: true }).click()
    }
    await expect(label).toHaveText('Plan running')
    expect((await label.boundingBox())!.height).toBeLessThan(24)
    expect((await pill.boundingBox())!.height).toBeLessThan(50)
  })
}

test('a narrow rail folds every plan action into one status menu', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 })
  await connect(page, true)
  const area = page.getByRole('region', { name: 'Plan controls' })
  await expect(area.getByRole('button')).toHaveCount(1)
  await area.getByRole('button', { name: /Plan idle/ }).click()
  for (const name of ['Run plan', 'Stop plan', 'Stop chat agents'])
    await expect(area.getByRole('button', { name, exact: true })).toBeVisible()
  await area.getByRole('button', { name: 'Run plan', exact: true }).click()
  await expect(area).toContainText('Plan running')
  await area.getByRole('button', { name: /Plan running/ }).click()
  await expect(area.getByRole('button', { name: 'Pause plan', exact: true })).toBeVisible()
})

test('task actions distinguish a claim, a background run and a scoped stop', async ({ page }) => {
  host.state.tasks[0].status = 'pending'
  await connect(page, true)
  await nav(page, 'Tasks').click()
  await page.getByRole('button', { name: /Validate worktree IDs/ }).click()
  const dialog = page.getByRole('dialog')
  const claim = dialog.getByRole('button', { name: 'Claim task' })
  host.state.refuse['tasks/action'] = { status: 409, message: 'Start refused while the queue runs.' }
  await claim.click()
  await expect(dialog.getByRole('alert')).toContainText('Start refused while the queue runs.')
  delete host.state.refuse['tasks/action']
  await claim.click()
  await expect(dialog).toContainText('Task claimed.')
  host.state.tasks[0].status = 'in_progress'
  await dialog.getByRole('button', { name: 'Run task' }).click()
  await expect(claim).toBeDisabled()
  await dialog.getByRole('button', { name: 'Stop task' }).click()
  await expect(dialog).toContainText('Stop requested for this task.')
  expect(host.state.controls).toEqual([
    'tasks/action {"action":"start","taskId":"task-87"}',
    'tasks/action {"action":"start","taskId":"task-87"}',
    'tasks/dispatch {"taskId":"task-87"}',
    'stop {"taskId":"task-87"}',
  ])
})

test('phone owners can find plan controls and copy Add task guidance', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await connect(page, true)
  await nav(page, 'Tasks').click()
  await page.getByRole('button', { name: /Plan idle/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Plan actions' })
  for (const name of ['Run plan', 'Stop plan', 'Stop chat agents'])
    await expect(sheet.getByRole('button', { name, exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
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

for (const owner of [false, true]) {
  test((owner ? 'offline owners' : 'viewers') + ' have no plan or task controls', async ({ page }) => {
    await connect(page, owner)
    await nav(page, 'Tasks').click()
    if (owner) {
      host.state.offline = true
      await signal(page, 'offline')
      await expect(page.locator('.source-menu:visible')).toHaveText('Offline')
    }
    await expect(page.getByRole('region', { name: 'Plan controls' })).toHaveCount(0)
    await expect(page.getByRole('group', { name: 'Plan state' })).toContainText(
      owner ? /Plan was \w+/ : /Plan \w+/,
    )
    await expect(page.getByRole('button', { name: /Run plan|Pause plan|Resume plan/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Add task' })).toHaveCount(0)
    await page.getByRole('button', { name: /Validate worktree IDs/ }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Task controls' })).toHaveCount(0)
  })
}

async function inspectTask(page: Page, owner = true, title = 'Validate worktree IDs') {
  await connect(page, owner)
  await nav(page, 'Tasks').click()
  await page.getByRole('button', { name: new RegExp(title) }).click()
  return page.getByRole('dialog')
}

test('the inspector loads a recorded transcript on demand and keeps the raw log separate', async ({
  page,
}) => {
  const dialog = await inspectTask(page)
  await expect(dialog.getByRole('tab')).toHaveText([
    'Overview',
    'Transcript',
    'Changes',
    'Checks',
    'Evidence',
    'Decisions',
  ])
  await expect(dialog.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
  await expect(dialog).toContainText('Model assignment')
  expect(host.state.detailReads).toEqual([])
  await dialog.getByRole('tab', { name: 'Transcript' }).click()
  await expect(dialog).toContainText('2 events')
  await expect(dialog.getByRole('listitem')).toHaveCount(2)
  await expect(dialog).toContainText('Checking IDs')
  await expect(dialog).not.toContainText('runner stdout')
  expect(host.state.detailReads).toEqual(['tasks/runs?taskId=task-87', 'runs/transcript?run=run-87'])
  await dialog.getByLabel('Run for task-87').selectOption('run-older')
  await expect(dialog).toContainText('Earlier attempt')
  const raw = dialog.getByRole('switch', { name: 'Raw log' })
  await raw.click()
  await expect(dialog).toContainText('runner stdout')
  await expect(dialog).not.toContainText('Earlier attempt')
  expect(host.state.detailReads.at(-1)).toBe('tasks/logs?taskId=task-87')
  await raw.click()
  await expect(dialog).toContainText('Earlier attempt')
  await expect(dialog).not.toContainText('runner stdout')
})

test('Changes reads full task diffs and selects worktrees by task or branch alone', async ({ page }) => {
  const dialog = await inspectTask(page)
  await dialog.getByRole('tab', { name: 'Changes' }).click()
  await expect(dialog).toContainText('+checkedId')
  const source = dialog.getByLabel('Compare changes')
  await source.selectOption('agent/task-87')
  await expect(dialog).toContainText('+task notes')
  expect(host.state.detailReads.at(-1)).toBe('worktrees/diff?taskId=task-87')
  await source.selectOption('feature/notes')
  await expect(dialog).toContainText('+branch notes')
  await expect(dialog).not.toContainText('+checkedId')
  expect(host.state.detailReads.at(-1)).toBe('worktrees/diff?branch=feature%2Fnotes')
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 760 })
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
})

test('a failed transcript can be retried without opening the raw log', async ({ page }) => {
  host.state.failing.add('runs/transcript')
  const dialog = await inspectTask(page)
  await dialog.getByRole('tab', { name: 'Transcript' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Could not load transcript')
  host.state.failing.clear()
  await dialog.getByRole('button', { name: 'Retry' }).click()
  await expect(dialog).toContainText('Checking IDs')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
})

test('tasks without recorded events have an empty transcript', async ({ page }) => {
  const dialog = await inspectTask(page, true, 'Show escalation notes')
  await dialog.getByRole('tab', { name: 'Transcript' }).click()
  await expect(dialog).toContainText('No transcript events yet')
  expect(host.state.detailReads.at(-1)).toBe('runs/transcript?run=task-88')
})

test('viewer tabs explain access without requesting owner data', async ({ page }) => {
  const reads: string[] = []
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname
    const details =
      /^(runs|transcript|logs|lane-transcript|changes|worktrees|worktree-diff|scorecard|proofs)$/
    if (details.test(path.split('/').at(-1)!)) reads.push(path)
  })
  const dialog = await inspectTask(page, false)
  for (const name of ['Transcript', 'Changes', 'Checks', 'Evidence']) {
    await dialog.getByRole('tab', { name }).click()
    await expect(dialog.getByRole('tabpanel')).toContainText('Read-only')
    await expect(dialog.getByRole('switch')).toHaveCount(0)
    await expect(dialog.locator('pre')).toHaveCount(0)
  }
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('tab', { name: 'Worktrees' }).click()
  await expect(page.getByRole('tabpanel')).toContainText('Read-only')
  expect(reads).toEqual([])
})

test('Checks merges scorecard attempts and newer activity once, newest first', async ({ page }) => {
  const at = host.state.startedAt
  const verify = { kind: 'verify', lane: { id: 'runner' }, task: { id: 'task-87' } }
  host.state.events.push(
    { ...verify, at, data: { pass: false } },
    { ...verify, at: new Date(Date.parse(at) + 60000).toISOString(), data: { pass: true } },
  )
  const dialog = await inspectTask(page)
  await dialog.getByRole('tab', { name: 'Checks' }).click()
  await expect(dialog.locator('pre')).toHaveText('npm test')
  await expect(dialog).toContainText('Attempts (2)')
  await expect(dialog.locator('strong')).toHaveText(['Passed', 'Failed'])
  await expect(dialog.locator('time')).toHaveCount(2)
  expect(host.state.detailReads).toEqual(['scorecard/task?id=task-87'])
})

test('Checks can retry the scorecard and show an attempt absent from activity', async ({ page }) => {
  host.state.failing.add('scorecard/task')
  const dialog = await inspectTask(page)
  await dialog.getByRole('tab', { name: 'Checks' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Could not load scorecard')
  host.state.failing.clear()
  await dialog.getByRole('button', { name: 'Retry' }).click()
  await expect(dialog).toContainText('Attempt 1')
  await expect(dialog).toContainText('Failed')
})

test('Evidence loads all four artifact kinds on demand', async ({ page }) => {
  const files = ['screen.png', 'video.webm', 'requests.json', 'console.json']
  host.state.proof.criteria[0].artifacts = ['screenshot', 'recording', 'requests', 'console'].map(
    (kind, index) => ({ kind, file: files[index], check: 'login', bytes: 2 }),
  )
  const dialog = await inspectTask(page)
  expect(host.state.proofReads).toBe(0)
  await dialog.getByRole('tab', { name: 'Evidence' }).click()
  await expect(dialog.getByRole('img', { name: 'screen.png' })).toBeVisible()
  await expect(dialog.getByRole('link', { name: 'Download recording' })).toHaveAttribute(
    'download',
    files[1],
  )
  await expect(dialog.getByRole('link', { name: 'Request log' })).toHaveAttribute('download', files[2])
  await expect(dialog.getByRole('link', { name: 'Console log' })).toHaveAttribute('download', files[3])
})

test('Decisions scopes proposals and recorded outcomes to the inspected task', async ({ page }) => {
  ownerRequest()
  proposedChanges()
  const proposal = {
    taskId: 'task-89',
    createdAt: host.state.startedAt,
    seen: 'original',
    status: 'proposed',
  }
  const approved = {
    ...proposal,
    status: 'approved',
    decidedBy: 'Morgan',
    decidedAt: proposal.createdAt,
  }
  const plan = { change: { notes: 'Update the test.' }, reason: 'Avoid a timeout.' }
  host.state.changes.push(
    { ...proposal, ...plan, id: 'pc-4' },
    { ...approved, ...plan, id: 'pc-5' },
    { ...approved, ...plan, id: 'pc-6', taskId: 'task-90' },
  )
  host.state.learnings.push(
    { ...proposal, id: 'learn-2', insight: 'Check the worker count.' },
    { ...approved, id: 'learn-3', status: 'rejected', insight: 'Old lesson.' },
  )
  const dialog = await inspectTask(page, false, 'Stabilize worker tests')
  await dialog.getByRole('tab', { name: 'Decisions' }).click()
  await expect(dialog).toContainText('Open proposals (3)')
  await expect(dialog).toContainText('Use the older package.')
  await expect(dialog).toContainText('Update the test.')
  await expect(dialog).toContainText('Check the worker count.')
  await expect(dialog).toContainText('Decision history (2)')
  await expect(dialog).toContainText('plan/pc-5 · Approved')
  await expect(dialog).toContainText('lesson/learn-3 · Rejected')
  await expect(dialog).toContainText('Morgan')
  await expect(dialog.locator('time')).toHaveCount(5)
  await expect(dialog).not.toContainText(/pc-6|Check the link|Run the focused test/)
  await dialog.getByRole('button', { name: 'View requests' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Needs you' })).toBeVisible()
})

test('Checks, Evidence and Decisions explain empty task histories', async ({ page }) => {
  host.state.proof.criteria = []
  const dialog = await inspectTask(page, true, 'Show escalation notes')
  for (const [name, message] of [
    ['Checks', 'No checks recorded yet'],
    ['Evidence', 'Nothing to review.'],
    ['Decisions', 'No proposals or decisions for this task'],
  ]) {
    await dialog.getByRole('tab', { name }).click()
    await expect(dialog.getByRole('tabpanel')).toContainText(message)
  }
})

test('Agents, Tasks, Activity and Needs you open the same task inspector', async ({ page }) => {
  Object.assign(host.state.escalations[0], {
    classification: 'REQUIRE_HUMAN_DECISION',
    taskId: 'task-87',
  })
  await connect(page)
  const dialog = page.getByRole('dialog')
  const requests = page.getByRole('region', { name: 'Needs you' })
  for (const screen of ['Agents', 'Tasks', 'Activity', 'Overview']) {
    await nav(page, screen).click()
    if (screen === 'Overview') {
      await page.getByRole('button', { name: 'Review request' }).click()
      await requests.locator('.decision-row').first().click()
      await requests.locator('details.technical summary').click()
    }
    const source = screen === 'Overview' ? requests : page
    await source.getByRole('button', { name: /Validate worktree IDs/ }).click()
    await expect(dialog).toHaveAccessibleName('Validate worktree IDs')
    await expect(dialog).toContainText('m2 · task-87')
    await expect(dialog.getByRole('tab')).toHaveText([
      'Overview',
      'Transcript',
      'Changes',
      'Checks',
      'Evidence',
      'Decisions',
    ])
    await dialog.getByRole('tab', { name: 'Decisions' }).click()
    await expect(dialog).toContainText('The proposed change needs owner review.')
    await page.goBack()
    if (screen === 'Overview') {
      await expect(requests.locator('.decision-card')).toBeVisible()
      await page.goBack()
      await page.goBack()
    }
    await expect(dialog).toHaveCount(0)
    await expect(requests).toHaveCount(0)
  }
})

test('a Tasks link restores the milestone, filter, task and inspector tab across Back and Forward', async ({
  page,
}) => {
  await connect(page)
  await nav(page, 'Tasks').click()
  await page.getByLabel('Milestone').selectOption('m3')
  await page.getByLabel('Filter tasks').selectOption('Blocked')
  await page.getByRole('button', { name: /Migrate pairing store/ }).click()
  const dialog = page.getByRole('dialog')
  const evidence = dialog.getByRole('tab', { name: 'Evidence' })
  await evidence.click()
  const link = page.url()
  expect(link).toContain('tasks=board')
  await page.reload()
  await expect(page.locator('h1')).toHaveText('Tasks')
  await expect(dialog).toHaveAccessibleName('Migrate pairing store')
  await expect(evidence).toHaveAttribute('aria-selected', 'true')
  await page.goBack()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByLabel('Milestone')).toHaveValue('m3')
  await expect(page.getByLabel('Filter tasks')).toHaveValue('Blocked')
  await page.goForward()
  await expect(page).toHaveURL(link)
  await expect(evidence).toHaveAttribute('aria-selected', 'true')
})

test('a taskless Activity event opens the same run as the Agents lane', async ({ page }) => {
  const at = host.state.startedAt
  const lane = { id: 'inspector-session', role: 'verifier' }
  host.state.lanes.push({
    ...lane,
    kind: 'subagent',
    status: 'active',
    model: 'gpt-4.1',
    task: null,
    startedAt: at,
    lastAt: at,
  })
  host.state.events.push({ at, kind: 'run', lane, data: { status: 'running' } })
  await connect(page)
  await nav(page, 'Agents').click()
  await page.locator('.timeline-row', { hasText: 'Verifier' }).click()
  const run = new URLSearchParams(new URL(page.url()).hash.slice(1)).get('run')
  expect(run).toBeTruthy()
  await page.goBack()
  await nav(page, 'Activity').click()
  await page.getByRole('button', { name: /Run started/ }).click()
  expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).get('run')).toBe(run)
  await page.reload()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toHaveAccessibleName('Run started')
  await expect(dialog).toContainText('This run · Verifier')
  await expect(dialog).toContainText('gpt-4.1')
})

test('Tasks keeps the selected milestone, filters and task focus across views', async ({ page }) => {
  await connect(page, true)
  await nav(page, 'Tasks').click()
  await page.getByLabel('Milestone').selectOption('m3')
  await page.getByLabel('Filter tasks').selectOption('Blocked')
  await page.getByRole('searchbox').fill('pairing')
  await page.getByRole('tab', { name: 'Worktrees' }).click()
  await expect(page).toHaveURL(/tasks=worktrees&filter=Blocked&milestone=m3/)
  await page.getByRole('tab', { name: 'Flow' }).click()
  await expect(page.getByLabel('Milestone')).toHaveValue('m3')
  await expect(page.getByLabel('Filter tasks')).toHaveValue('Blocked')
  await expect(page.getByRole('searchbox')).toHaveValue('pairing')
  const task = page.getByRole('button', { name: /Migrate pairing store/ })
  await task.click()
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Migrate pairing store')
  await expect(page).toHaveURL(/tasks=flow&filter=Blocked&milestone=m3&task=task-91/)
  await page.keyboard.press('Escape')
  await expect(task).toBeFocused()
  await page.getByRole('tab', { name: 'Board' }).click()
  await expect(page.getByLabel('Milestone')).toHaveValue('m3')
  await expect(task).toBeVisible()
})

test('Flow links a waiting task to its prerequisite and opens either in the inspector', async ({
  page,
}) => {
  await connect(page)
  await nav(page, 'Tasks').click()
  await page.getByRole('tab', { name: 'Flow' }).click()
  await expect(page.getByText('Migrate pairing store')).toHaveCount(0)
  const group = page.getByRole('region', { name: 'Waiting on Validate worktree IDs' })
  for (const title of ['Validate worktree IDs', 'Add dev link CLI']) {
    await page.getByRole('searchbox').fill(title)
    await expect(group.getByRole('button')).toHaveCount(2)
    await group.getByRole('button', { name: new RegExp(title) }).click()
    await expect(page.getByRole('dialog')).toHaveAccessibleName(title)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
})

test('worktrees open task changes or the running transcript without loading raw logs', async ({
  page,
}) => {
  await connect(page, true)
  await nav(page, 'Tasks').click()
  await page.getByRole('tab', { name: 'Worktrees' }).click()
  const dialog = page.getByRole('dialog')
  await page.getByRole('button', { name: /agent\/task-86/ }).click()
  await expect(dialog).toHaveAccessibleName('Write the changelog')
  await expect(dialog.getByRole('tab', { name: 'Changes' })).toHaveAttribute('aria-selected', 'true')
  await expect(dialog).toContainText('+checkedId')
  expect(host.state.detailReads).toContain('tasks/changes?taskId=task-86&full=true')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: /agent\/task-87/ }).click()
  await expect(dialog).toHaveAccessibleName('Validate worktree IDs')
  await expect(dialog.getByRole('tab', { name: 'Transcript' })).toHaveAttribute('aria-selected', 'true')
  await expect(dialog).toContainText('Checking IDs')
  await expect(dialog.getByRole('switch', { name: 'Raw log' })).not.toBeChecked()
  expect(host.state.detailReads.some((path) => path.startsWith('tasks/logs'))).toBe(false)
})

test('a branch-only worktree loads its own changes and can retry in place', async ({ page }) => {
  await connect(page, true)
  await nav(page, 'Tasks').click()
  await page.getByRole('tab', { name: 'Worktrees' }).click()
  const row = page.getByRole('button', { name: /feature\/notes/ })
  host.state.failing.add('worktrees/diff')
  await row.click()
  const dialog = page.getByRole('dialog', { name: 'Changes · feature/notes' })
  await expect(dialog.getByRole('alert')).toContainText('Could not load branch changes')
  host.state.failing.clear()
  await dialog.getByRole('button', { name: 'Retry' }).click()
  await expect(dialog).toContainText('notes.md')
  await expect(dialog).toContainText('+branch notes')
  expect(host.state.detailReads.at(-1)).toBe('worktrees/diff?branch=feature%2Fnotes')
  await page.keyboard.press('Escape')
  await expect(row).toBeFocused()
})

test('each Tasks deep link restores its tab and focused task on reload', async ({ page }) => {
  await connect(page, true)
  for (const name of ['Board', 'Flow', 'Worktrees']) {
    const params = 'tasks=' + name.toLowerCase() + '&milestone=m2&task=task-87&tab=checks'
    await page.goto(host.address + '/#page=Tasks&' + params)
    await page.reload()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toHaveAccessibleName('Validate worktree IDs')
    await expect(dialog.getByRole('tab', { name: 'Checks' })).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('tabpanel', { name })).toBeVisible()
  }
})

async function openSettings(page: Page, owner = true) {
  await connect(page, owner)
  await page.keyboard.press('Control+,')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('h1')).toHaveText('Settings')
  await expect(page).toHaveURL(/#page=Settings$/)
}

for (const theme of ['dark', 'light'] as const) {
  test(`Settings at 1440 px in ${theme} is saved for review`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const scheme = theme === 'light' ? 'Light' : 'Dark'
    await page.addInitScript((value) => {
      localStorage.setItem(
        'nativ-studio.live.appearance.v1',
        JSON.stringify({ scheme: value, solid: null, reduceMotion: false }),
      )
    }, scheme)
    await openSettings(page)
    await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0)
    await page.screenshot({ path: settingsShots + `settings-${theme}.png`, fullPage: true })
  })
}

test('live Settings theme previews keep a gap and stay under 36rem at 1440 px', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openSettings(page)
  const labels = page.locator('.color-schemes label')
  await expect(labels).toHaveCount(3)
  const boxes = await labels.evaluateAll((items) =>
    items.map((item) => item.getBoundingClientRect().toJSON()),
  )
  for (const [index, box] of boxes.entries()) {
    expect(box.width).toBeLessThan(220)
    if (index === 0) continue
    const previous = boxes[index - 1]
    expect(box.x - (previous.x + previous.width)).toBeGreaterThanOrEqual(8)
  }
  expect(boxes[2].x + boxes[2].width - boxes[0].x).toBeLessThanOrEqual(576)
})

test('live Settings shares browser preferences, keeps five destinations and restores its link', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await openSettings(page)
  const browser = page.getByRole('region', { name: 'This browser' })
  await expect(browser).toContainText('Appearance stays in this browser')
  await expect(page.getByRole('region', { name: 'Project', exact: true })).toContainText(
    'Changes apply to everyone',
  )
  await expect(page.locator('nav button')).toHaveCount(5)
  await expect(page.locator('nav [aria-current]')).toHaveCount(0)
  await browser.getByRole('radio', { name: 'Light' }).check()
  await browser.getByRole('switch', { name: 'Reduce motion' }).click()
  await page.locator('.source-menu:visible').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('switch', { name: 'Dark mode' })).not.toBeChecked()
  await dialog.getByRole('switch', { name: 'Reduce transparency' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(browser.getByRole('switch', { name: 'Reduce transparency' })).toBeChecked()
  await page.goBack()
  await expect(page.locator('h1')).toHaveText('Overview')
  await page.goto(host.address + '/#page=Settings')
  await page.reload()
  await expect(page.locator('h1')).toHaveText('Settings')
  await expect(page.locator('.studio')).toHaveClass(/light solid reduce-motion/)
  expect(await page.evaluate(() => localStorage.getItem('nativ-studio.demo.appearance.v1'))).toBeNull()
  await expect(page.getByLabel('Density')).toHaveValue('comfortable')
  for (const width of [1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      String(width),
    ).toBe(true)
  }
})

test('project settings validate bounds and confirm only the changed values', async ({ page }) => {
  await openSettings(page)
  const field = page.getByRole('spinbutton', { name: 'Parallel tasks' })
  const save = page.getByRole('button', { name: 'Save project settings' })
  await expect(page.getByRole('spinbutton')).toHaveCount(PROJECT_SETTINGS.length)
  await expect(field).toHaveValue('2')
  for (const value of ['0', '9', '1.5', '']) {
    await field.fill(value)
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByRole('alert')).toContainText('whole number from 1 to 8')
    await expect(save).toBeDisabled()
  }
  await field.fill('4')
  await save.click()
  const dialog = page.getByRole('dialog', { name: 'Save changes for everyone?' })
  await expect(dialog).toContainText('Parallel tasks will change from 2 to 4 tasks.')
  await expect(dialog).not.toContainText('Check timeout')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  expect(host.state.writes).toBe(0)
  host.state.numeric.activity.retainDays = 25
  await save.click()
  await dialog.getByRole('button', { name: 'Save for everyone' }).click()
  await expect(page.getByText('Project settings saved for everyone.')).toBeVisible()
  expect(host.state.numeric.queue.concurrency).toBe(4)
  await expect(page.getByLabel('Keep activity')).toHaveValue('25')
  await expect(save).toBeDisabled()
  expect(host.state.writes).toBe(1)
})

test('Home layout saves density and tile choices for everyone', async ({ page }) => {
  await openSettings(page)
  const density = page.getByLabel('Density')
  await density.selectOption('compact')
  await page.getByRole('switch', { name: 'Agents' }).click()
  const worktrees = page.getByRole('switch', { name: 'Worktrees' })
  await worktrees.click()
  await page.getByRole('button', { name: 'Save Home layout' }).click()
  await expect(page.getByRole('dialog')).toContainText(
    'compact density and show Activity feed, Worktrees',
  )
  await page.getByRole('button', { name: 'Save for everyone' }).click()
  await expect(page.getByText('Home layout saved for everyone.')).toBeVisible()
  expect(host.state.home).toEqual({ density: 'compact', tiles: ['feed', 'worktrees'] })
  await page.reload()
  await expect(density).toHaveValue('compact')
  await expect(worktrees).toBeChecked()
})

test('viewers can read project values without requesting the owner-only layout', async ({ page }) => {
  const reads: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/home')) reads.push(request.url())
  })
  await openSettings(page, false)
  await expect(page.getByText(/Read-only\. To change project settings/)).toBeVisible()
  await expect(page.getByLabel('Parallel tasks')).toHaveValue('2')
  await expect(page.getByLabel('Parallel tasks')).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Save project settings' })).toBeDisabled()
  await expect(
    page.getByText('Read-only. To view or change the Home layout, run nativ studio in a terminal.'),
  ).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Reduce transparency' })).toBeEnabled()
  expect(reads).toEqual([])
  expect(host.state.writes).toBe(0)
})

test('offline owners keep the saved values and cannot submit a pending change', async ({ page }) => {
  await openSettings(page)
  await expect(page.getByLabel('Density')).toHaveValue('comfortable')
  const tasks = page.getByLabel('Parallel tasks')
  await tasks.fill('3')
  await page.getByRole('button', { name: 'Save project settings' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  host.state.offline = true
  await signal(page, 'offline')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(tasks).toBeDisabled()
  await expect(tasks).toHaveValue('2')
  await expect(page.getByLabel('Density')).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Save Home layout' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Reload', exact: true })).toHaveCount(0)
  host.state.offline = false
  await signal(page, 'online')
  await expect(tasks).toBeEnabled()
  expect(host.state.writes).toBe(0)
})

test('a lost project save reply requires a fresh read before editing again', async ({ page }) => {
  await openSettings(page)
  const tasks = page.getByLabel('Parallel tasks')
  await tasks.fill('5')
  await page.getByRole('button', { name: 'Save project settings' }).click()
  host.state.lostResponse = true
  await page.getByRole('button', { name: 'Save for everyone' }).click()
  await expect(page.getByRole('alert')).toContainText('Save outcome unknown')
  await expect(tasks).toBeDisabled()
  await page.getByRole('button', { name: 'Reload' }).click()
  await expect(tasks).toBeEnabled()
  await expect(tasks).toHaveValue('5')
  expect(host.state.writes).toBe(1)
})

for (const owner of [true, false]) {
  test(`Host tools stay local for a ${owner ? 'project owner' : 'viewer'}`, async ({ page }) => {
    const requests: string[] = []
    const database =
      /\/(db|database|status|env-info|schema|diff|connect|export-contract|data|tests\/generate)(\/|$)/
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname
      if (database.test(path)) requests.push(path)
    })
    await openSettings(page, owner)
    await expect(page.getByLabel('Parallel tasks')).toBeVisible()
    const tools = page.getByRole('region', { name: 'Computer tools' })
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 844 })
      await tools.scrollIntoViewIfNeeded()
      await expect(tools.getByText('nativ studio --legacy')).toBeVisible()
      await expect(tools.getByText('Go to Database', { exact: true })).toBeVisible()
      await expect(tools.getByText('studio>')).toHaveCount(0)
      const step = tools.getByRole('listitem').filter({ hasText: 'previous Studio, press' })
      await expect(step.locator('kbd')).toHaveText(['Ctrl', 'K', 'Cmd', 'K'])
      for (const key of await step.locator('kbd').all()) await expect(key).toBeVisible()
      await expect(tools.getByRole('link')).toHaveCount(0)
      const scan = await new AxeBuilder({ page })
        .include('[aria-labelledby="host-tools-heading"]')
        .analyze()
      expect(scan.violations).toEqual([])
    }
    const online = await tools.innerText()
    host.state.offline = true
    await signal(page, 'offline')
    await expect(page.locator('.source-menu:visible')).toHaveText('Offline')
    expect(await tools.innerText()).toBe(online)
    expect(requests).toEqual([])
  })
}

function gear(page: Page) {
  return page.locator('.settings-entry:visible')
}

test('the gear opens Settings and Done, Esc and the shortcut return to the same page', async ({
  page,
}) => {
  await connect(page, true)
  await nav(page, 'Tasks').click()
  await page.getByRole('tab', { name: 'Flow' }).click()
  const hash = new URL(page.url()).hash
  for (const leave of ['Done', 'Escape', 'Control+,']) {
    await gear(page).click()
    await expect(page.locator('h1')).toHaveText('Settings')
    await expect(gear(page)).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('nav [aria-current]')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Run plan|Pause plan|Resume plan/ })).toHaveCount(0)
    if (leave === 'Done') await page.getByRole('button', { name: 'Done' }).click()
    else await page.keyboard.press(leave)
    await expect(page.locator('h1')).toHaveText('Tasks')
    expect(new URL(page.url()).hash).toBe(hash)
    await expect(page.getByRole('tab', { name: 'Flow' })).toHaveAttribute('aria-selected', 'true')
  }
  await page.keyboard.press('Control+,')
  await expect(page.locator('h1')).toHaveText('Settings')
  await page.keyboard.press('Meta+,')
  await expect(page.locator('h1')).toHaveText('Tasks')
})

test('on a phone the gear sits in the header and a right swipe leaves Settings', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await connect(page, true)
  await nav(page, 'Activity').click()
  await page.evaluate(() => window.scrollTo(0, 40))
  const header = page.locator('.top')
  await header.getByRole('button', { name: 'Settings' }).click()
  await expect(page.locator('h1')).toHaveText('Settings')
  await expect(page.locator('nav button')).toHaveCount(5)
  await page.evaluate(() => {
    const target = document.querySelector('main') as HTMLElement
    const touch = (type: string, x: number) =>
      target.dispatchEvent(
        new TouchEvent(type, {
          bubbles: true,
          touches:
            type === 'touchend' ? [] : [new Touch({ identifier: 1, target, clientX: x, clientY: 300 })],
          changedTouches: [new Touch({ identifier: 1, target, clientX: x, clientY: 300 })],
        }),
      )
    touch('touchstart', 40)
    touch('touchend', 240)
  })
  await expect(page.locator('h1')).toHaveText('Activity')
})

for (const width of [320, 390, 820, 1440]) {
  test(`the project stamp stays visible without overflow at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await connect(page)
    const stamp = page.locator('.project-stamp:visible')
    await expect(stamp).toHaveCount(1)
    await expect(stamp).toContainText('nativ')
    await expect(stamp).toContainText('Updated')
    await expect(stamp.getByRole('button', { name: 'Refresh project' })).toBeVisible()
    const box = await stamp.boundingBox()
    expect(box!.x + box!.width).toBeLessThanOrEqual(width)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await stamp.locator('.stamp-text').focus()
    await expect(stamp).toContainText(/\d{4}|\d{1,2}\/\d{1,2}/)
  })
}

test('Agents directory lists reported roles, finds tasks and shows only future models', async ({
  page,
}) => {
  await connect(page, true)
  await nav(page, 'Agents').click()
  await expect(page.locator('.next-models')).toContainText('Manage')
  await expect(page.locator('.next-models')).toContainText('Inherited')
  await page.getByRole('tab', { name: /Directory/ }).click()
  const search = page.getByLabel('Search directory')
  await expect(page.locator('.role-groups .line')).toHaveCount(5)
  await search.fill('#87')
  await expect(page.locator('.role-groups .line')).toHaveCount(1)
  await expect(page.locator('.role-groups .line')).toContainText('task-87')
  await expect(page.locator('.role-groups .line')).not.toContainText('#task-87')
  await page.locator('.role-groups .line').click()
  await expect(page.getByRole('dialog')).toContainText('task-87')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await search.fill('no such agent')
  await expect(page.getByText('No matching agents')).toBeVisible()
  await page.getByRole('button', { name: 'Clear search' }).click()
  await expect(page.locator('.role-groups .line')).toHaveCount(5)
  await page.locator('.role-groups .line', { hasText: 'Documenter' }).click()
  await expect(page.getByRole('dialog')).toContainText('Documenter')
})

test('Agents hides Manage from viewers', async ({ page }) => {
  await connect(page)
  await nav(page, 'Agents').click()
  await expect(page.locator('.next-models')).toBeVisible()
  await expect(page.locator('.next-models').getByRole('button', { name: /Manage/ })).toHaveCount(0)
})
