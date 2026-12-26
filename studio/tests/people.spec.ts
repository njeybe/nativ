import { test, expect, type Page } from '@playwright/test'
import { fixture } from './fixture.ts'

let host: Awaited<ReturnType<typeof fixture>>

// Realistic plain names and finish dates the team wrote for the fixture tasks.
const plain = {
  'task-87': 'Worktree IDs stay unique across branches',
  'task-88': 'Escalation notes are easy to read on a phone',
  'task-89': 'Test runs finish even under heavy load',
  'task-90': 'Developers can link a second device',
  'task-86': 'The changelog lists every change this week',
  'task-91': 'Pairing data is kept safely between restarts',
}

test.beforeEach(async () => {
  host = await fixture()
  for (const [id, title] of Object.entries(plain)) {
    host.state.outcomes[id] = { title } as { problem?: string }
  }
  host.state.outcomes['task-87'] = { title: plain['task-87'], expectedAt: '2027-01-15' } as {
    problem?: string
  }
  host.state.outcomes['task-89'] = { title: plain['task-89'], problem: 'Three checks timed out.' } as {
    problem?: string
  }
})
test.afterEach(() => host.close())

async function connect(page: Page, owner = true) {
  await page.goto(host.issueLink(owner))
  await expect(page.locator('h1')).toHaveText('Overview')
}

function nav(page: Page, name: string) {
  return page.getByRole('navigation').getByRole('button', { name })
}

test('Tasks read in plain words and never show a technical id in the list', async ({ page }) => {
  await connect(page)
  await nav(page, 'Tasks').click()
  const rows = page.locator('.task-entry .line')
  await expect(rows.first()).toContainText(plain['task-89'])
  await expect(page.locator('.task-entry', { hasText: 'Three checks timed out.' })).toHaveCount(1)
  await expect(page.locator('.task-list')).not.toContainText('task-')
  await expect(page.getByText('Technical details')).toHaveCount(0)
})

test('Tasks put paused work first, then in progress, waiting and finished', async ({ page }) => {
  await connect(page)
  await nav(page, 'Tasks').click()
  const states = await page.locator('.task-entry .task-state').allTextContents()
  const order = ['Paused', 'In progress', 'Waiting', 'Finished']
  const ranks = states.map((text) => order.indexOf(text)).filter((rank) => rank >= 0)
  expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
})

test('the message box and the send button do not touch', async ({ page }) => {
  await connect(page)
  await nav(page, 'Agents').click()
  await page.locator('.agent-list .line', { hasText: 'Builder' }).click()
  const dialog = page.getByRole('dialog')
  const box = dialog.getByLabel('Message to Builder')
  await expect(box).toHaveCSS('height', '48px')
  const field = await box.boundingBox()
  const send = await dialog.getByRole('button', { name: 'Send message' }).boundingBox()
  if (!field || !send) throw new Error('The message box or the send button has no box')
  expect(send.y - (field.y + field.height)).toBeGreaterThanOrEqual(16)
})

test('a message to a working agent shows Sent until the agent reads it', async ({ page }) => {
  await connect(page)
  await nav(page, 'Agents').click()
  await page.locator('.agent-list .line', { hasText: 'Builder' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Builder' })).toBeVisible()
  const box = dialog.getByLabel('Message to Builder')
  await box.fill('Please check the cart totals first.')
  await dialog.getByRole('button', { name: 'Send message' }).click()
  await expect(dialog.locator('.agent-messages li').first()).toContainText(
    'Please check the cart totals first.',
  )
  await expect(dialog.locator('.agent-messages small').first()).toHaveText(
    'Sent · Waiting for the next step',
  )
  await expect(box).toHaveValue('')
  expect(host.state.inbox).toHaveLength(1)
})
