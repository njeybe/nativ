import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const dir = process.env.NATIV_JOURNEY_DIR;
const SIZES = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
];

test('saves the new order after ArrowDown', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  for (const size of SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.goto('/items');
    const posted = page.waitForResponse(
      (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/order',
    );
    await page.getByRole('listitem').first().focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('listitem')).toHaveText(['Banana', 'Apple', 'Cherry']);
    await page.screenshot({ path: path.join(dir, 'failure-1.png') });
    await posted;
    const saved = await (await page.request.get('/order')).json();
    expect(saved, `${size.name} width`).toEqual(['b', 'a', 'c']);
  }

  expect(errors).toEqual([]);
});
