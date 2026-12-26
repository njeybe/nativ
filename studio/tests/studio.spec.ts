import { test, expect } from '@playwright/test'
import { readdir, readFile } from 'node:fs/promises'

test('production bundle excludes the component catalog', async () => {
  const files = await readdir('dist', { recursive: true })
  const catalog = /storybook|\.stories\.|iframe\.html|controls-form-fields--|foundations-surfaces--/i
  for (const file of files) {
    expect(file).not.toMatch(catalog)
    if (!/\.(js|css|html)$/.test(file)) continue
    const contents = await readFile('dist/' + file, 'utf8')
    expect(catalog.test(contents), file).toBe(false)
    if (file.endsWith('.css')) expect(contents.includes('gradient(')).toBe(false)
  }
})
