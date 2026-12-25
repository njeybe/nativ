import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const dir = process.env.NATIV_JOURNEY_DIR;

test('locks the account after five wrong passwords', async ({ page }) => {
  const consoleLines = [];
  const requests = [];
  page.on('console', (m) => consoleLines.push({ type: m.type(), text: m.text() }));
  page.on('response', (r) => requests.push({ status: r.status(), url: r.url() }));

  await page.goto('/login');
  for (let i = 0; i < 5; i += 1) {
    await page.getByLabel('Email').fill('ada@example.com');
    await page.getByLabel('Password').fill(`wrong-${i}`);
    await page.getByRole('button', { name: 'Log in' }).click();
  }
  await page.screenshot({ path: path.join(dir, 'failure-1.png') });
  fs.writeFileSync(path.join(dir, 'console.json'), JSON.stringify(consoleLines));
  fs.writeFileSync(path.join(dir, 'requests.json'), JSON.stringify(requests));
  await expect(page.getByText('Your account is locked')).toBeVisible({ timeout: 2000 });
});
