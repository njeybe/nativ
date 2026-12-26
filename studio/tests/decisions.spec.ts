import { expect, test, type Page } from '@playwright/test'
import { fixture } from './fixture.ts'

let host: Awaited<ReturnType<typeof fixture>>

test.beforeEach(async () => {
  host = await fixture()
  Object.assign(host.state.escalations[0], {
    classification: 'REQUIRE_HUMAN_DECISION',
    type: 'dependency_conflict',
    summary: 'Use the older package.',
  })
})
test.afterEach(() => host.close())

async function openNeedsYou(page: Page) {
  await page.goto(host.issueLink(true))
  await expect(page.locator('h1')).toHaveText('Overview')
  await page.locator('.request-link').click()
  return page.getByRole('region', { name: 'Needs you' })
}

test('a question row opens one card with both choices and Technical details closed', async ({
  page,
}) => {
  const dialog = await openNeedsYou(page)
  const row = dialog.locator('.decision-row').first()
  await expect(row).toContainText('Should the online shop keep taking orders')
  await row.click()
  await expect(dialog.getByText('If you say yes')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Continue', exact: true })).toHaveClass(/primary/)
  await expect(dialog.getByRole('button', { name: 'Wait', exact: true })).not.toHaveClass(/primary/)
  await expect(dialog).toContainText('Low risk')
  await expect(dialog).toContainText('The last price checks passed.')
  await expect(dialog.locator('details.technical')).not.toHaveAttribute('open', '')
  await dialog.locator('details.technical summary').click()
  await expect(dialog.locator('details.technical')).toContainText('Request ID')
  expect(host.state.forwarded).toEqual([])
})

test('a reload keeps the open decision with its question and back link, and the list stays a list', async ({
  page,
}) => {
  const dialog = await openNeedsYou(page)
  await dialog.locator('.decision-row').first().click()
  await expect(page.locator('h1')).toHaveText('Needs you')
  await page.reload()
  await expect(page.locator('h1')).toHaveText('Needs you')
  await expect(page.getByText('Should the online shop keep taking orders')).toBeVisible()
  await expect(page.getByRole('button', { name: 'All requests', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'All requests', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Needs you' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('region', { name: 'Needs you' })).toBeVisible()
  await expect(page.locator('.decision-row').first()).toContainText('Should the online shop keep taking orders')
  await expect(page.getByRole('button', { name: 'All requests', exact: true })).toHaveCount(0)
})

test('an open decision is titled Needs you while the menu stays on Overview', async ({ page }) => {
  const dialog = await openNeedsYou(page)
  await dialog.locator('.decision-row').first().click()
  await expect(page.locator('h1')).toHaveText('Needs you')
  await expect(page.getByRole('navigation').getByRole('button', { name: 'Overview' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await page.keyboard.press('Escape')
  await expect(page.locator('h1')).toHaveText('Overview')
})

test('without a plain explanation Studio asks for one instead of offering an approval', async ({
  page,
}) => {
  host.state.explanations['esc-1'] = 'none'
  const dialog = await openNeedsYou(page)
  await dialog.locator('.decision-row').first().click()
  await expect(dialog).toContainText('There’s no plain explanation yet.')
  await expect(dialog).toContainText('for your product')
  await expect(dialog.getByRole('button', { name: 'Continue', exact: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Ask for a simpler explanation' }).click()
  await expect(dialog).toContainText('Explanation requested. This decision is still open.')
  expect(host.state.explanationAsks).toHaveLength(1)
  expect(host.state.forwarded).toEqual([])
})

for (const width of [1440, 390]) {
  test(`the decision card fits without overflow at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const dialog = await openNeedsYou(page)
    await dialog.locator('.decision-row').first().click()
    await page.screenshot({ path: `test-results/decision-card-${width}.png` })
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  })
}

for (const width of [1440, 390]) {
  test(`the arrow of a Needs you row stands right of its risk on the same line at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    const dialog = await openNeedsYou(page)
    const row = dialog.locator('.decision-row').first()
    const risk = await row.locator('.decision-risk').boundingBox()
    const arrow = await row.locator('svg').last().boundingBox()
    if (!risk || !arrow) throw new Error('The row has no risk or arrow to measure')
    expect(arrow.x).toBeGreaterThanOrEqual(risk.x + risk.width)
    expect(arrow.y < risk.y + risk.height && risk.y < arrow.y + arrow.height).toBe(true)
  })
}

test('the Needs you heading shows no focus frame after a reload', async ({ page }) => {
  await openNeedsYou(page)
  await page.reload()
  const heading = page.locator('h2[tabindex="-1"]', { hasText: 'Needs you' })
  await expect(heading).toBeFocused()
  expect(await heading.evaluate((el) => el.matches(':focus-visible'))).toBe(true)
  expect(await heading.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none')
})

test('the explanation request button is only as wide as its text at 1440 px', async ({ page }) => {
  host.state.explanations['esc-1'] = 'none'
  await page.setViewportSize({ width: 1440, height: 900 })
  const dialog = await openNeedsYou(page)
  await dialog.locator('.decision-row').first().click()
  const button = dialog.getByRole('button', { name: 'Ask for a simpler explanation' })
  const fit = await button.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const style = getComputedStyle(el)
    const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
    return { button: el.getBoundingClientRect().width, text: range.getBoundingClientRect().width + padding }
  })
  expect(fit.button).toBeLessThanOrEqual(fit.text + 2)
})
