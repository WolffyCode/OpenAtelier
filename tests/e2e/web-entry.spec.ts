import { expect, test } from '@playwright/test';

test('浏览器端页面能打开，脚本执行了，控制台没有报错', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  await page.goto('/');
  await expect(page).toHaveTitle('OpenAtelier');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  expect(consoleErrors).toEqual([]);
});
