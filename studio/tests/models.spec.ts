import { test, expect, type Page } from '@playwright/test'
import { fixture } from './fixture.ts'

let host: Awaited<ReturnType<typeof fixture>>

test.beforeEach(async () => {
  host = await fixture()
  host.state.outcomes['task-90'] = { title: 'Developers can link a device' } as { problem?: string }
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

test('owner saves through Core and the current run keeps its original model', async ({ page }) => {
  await connect(page, true)
  await nav(page, 'Models').click()
  await page
    .locator('.models')
    .getByRole('button', { name: /Developer/ })
    .click()
  await expect(page.getByRole('dialog')).toContainText('Also affects Backend')
  const models = page.getByLabel('Provider and model')
  await expect(models.locator('option')).toHaveCount(2)
  await models.selectOption({ label: 'claude-cli · sonnet' })
  await page.getByLabel('Reasoning effort').selectOption('medium')
  await page.getByRole('button', { name: 'Save for future runs' }).click()
  await expect(page.getByRole('status')).toContainText('Worker will use sonnet')
  await nav(page, 'Tasks').click()
  await page.getByRole('searchbox').fill('sonnet')
  await expect(page.locator('.task-entry .line')).toHaveCount(1)
  await expect(page.locator('.task-entry')).toContainText('Developers can link a device')
  await page.getByRole('searchbox').fill('gpt-5.2')
  await expect(page.locator('.task-entry .line')).toHaveCount(2)
  expect(host.state.writes).toBe(1)
  expect(host.state.current.effort).toBe('medium')
  expect(host.state.unauthorizedWrites).toBe(0)
})

test('a lost reply is reconciled without a second save', async ({ page }) => {
  await connect(page, true)
  await nav(page, 'Models').click()
  await page
    .locator('.models')
    .getByRole('button', { name: /Developer/ })
    .click()
  await page.getByLabel('Provider and model').selectOption({ label: 'claude-cli · sonnet' })
  host.state.lostResponse = true
  await page.getByRole('button', { name: 'Save for future runs' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save for future runs' })).toBeDisabled()
  expect(host.state.writes).toBe(1)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Developer/ })).toContainText('sonnet')
})

test('a search finds a role that inherits Worker and opens its dialog', async ({ page }) => {
  await connect(page, true)
  await nav(page, 'Models').click()
  const models = page.locator('.models')
  await page.getByRole('searchbox').fill('Developer')
  await expect(models.locator('.job-row')).toHaveCount(1)
  const developer = models.getByRole('button', { name: /Developer/ })
  await expect(developer).toBeVisible()
  await developer.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toContainText('Also affects Backend')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await developer.click()
  await expect(page.getByRole('dialog')).toContainText('Also affects Backend')
})
