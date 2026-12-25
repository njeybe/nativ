import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { fixture } from './fixture.ts'

let host: Awaited<ReturnType<typeof fixture>>

test.beforeEach(async () => {
  host = await fixture()
})
test.afterEach(() => host.close())

const shots = fileURLToPath(new URL('../test-results/signed-out/', import.meta.url))
mkdirSync(shots, { recursive: true })

for (const width of [1440, 1024]) {
  for (const theme of ['dark', 'light'] as const) {
    test(`the signed-out screen fits and passes axe at ${width} px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      const scheme = theme === 'light' ? 'Light' : 'Dark'
      await page.addInitScript((value) => {
        localStorage.setItem(
          'nativ-studio.live.appearance.v1',
          JSON.stringify({ scheme: value, solid: null, reduceMotion: false }),
        )
      }, scheme)
      await page.goto(host.address)
      await expect(page.locator('h1')).toHaveText('Open Studio again')
      await expect(page.getByText('Run nativ studio in your project folder.')).toBeVisible()
      await expect(page.getByText('Still running? Press Enter in its terminal.')).toBeVisible()
      await expect(page.locator('input')).toHaveCount(0)
      const text = await page.locator('main').innerText()
      expect(text).not.toMatch(/phone|device|pair|host/i)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      const scan = await new AxeBuilder({ page }).analyze()
      const serious = scan.violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''))
      expect(serious.map((v) => v.id + ' ' + v.nodes[0]?.target)).toEqual([])
      await page.screenshot({ path: shots + `signed-out-${width}-${theme}.png`, fullPage: true })
    })
  }
}

for (const theme of ['dark', 'light'] as const) {
  test(`the signed-out logo uses the ink wordmark only in light, checked in ${theme}`, async ({ page }) => {
    const scheme = theme === 'light' ? 'Light' : 'Dark'
    await page.addInitScript((value) => {
      localStorage.setItem(
        'nativ-studio.live.appearance.v1',
        JSON.stringify({ scheme: value, solid: null, reduceMotion: false }),
      )
    }, scheme)
    await page.goto(host.address)
    await expect(page.locator('h1')).toHaveText('Open Studio again')
    const content = await page.locator('main img').evaluate((img) => getComputedStyle(img).content)
    // Vite inlines the small SVG, so the ink file shows by its ink fill colour.
    if (theme === 'light') expect(content).toContain('%23171417')
    else expect(content).not.toContain('%23171417')
  })
}

test('a sign-in in another tab is picked up when this tab gets focus', async ({ page }) => {
  await page.goto(host.address)
  await expect(page.locator('h1')).toHaveText('Open Studio again')
  const other = await page.context().newPage()
  await other.goto(host.issueLink(true))
  await expect(other.locator('h1')).toHaveText('Overview')
  await page.bringToFront()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.locator('h1')).toHaveText('Overview', { timeout: 10000 })
})

test('an old signed-out tab signs in by itself once a new tab is signed in', async ({ page }) => {
  await page.goto(host.address)
  await expect(page.locator('h1')).toHaveText('Open Studio again')
  const other = await page.context().newPage()
  await other.goto(host.issueLink(true))
  await expect(other.locator('h1')).toHaveText('Overview')
  await expect(page.locator('h1')).toHaveText('Overview', { timeout: 12000 })
})
