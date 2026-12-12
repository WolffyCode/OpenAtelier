// 端到端的测试 host 夹具（需求 0266）：页面像 Mac 客户端那样一起来就连着这条用例的测试 host，整页重载、同一个上下文里新开的
// 页面照样连着它；拔掉以后打开的页面没有本机 host
import { expect, test, unplugLocalHost } from '@openatelier/testkit/e2e';
import type { Page } from '@playwright/test';

/** 页面登记着的 host：hostId、是不是本机、连没连上。 */
function hostsOf(page: Page) {
  return page.evaluate(() =>
    (globalThis.openatelierTest?.hosts.list() ?? []).map(({ hostId, isLocal, state }) => ({
      hostId,
      isLocal,
      state,
    })),
  );
}

async function openPage(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
}

test('页面一起来就把测试 host 当本机 host 连上；整页重载、新开的页面照样连着它', async ({
  page,
  testHost,
}) => {
  const connected = [{ hostId: testHost.hostId, isLocal: true, state: 'online' }];
  await openPage(page);
  await expect.poll(() => hostsOf(page)).toEqual(connected);
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect.poll(() => hostsOf(page)).toEqual(connected);
  const other = await page.context().newPage();
  await openPage(other);
  await expect.poll(() => hostsOf(other)).toEqual(connected);
});

test('拔掉以后打开的页面没有本机 host，取 /plugins/ 的请求被掐掉', async ({ page }) => {
  unplugLocalHost(page.context());
  await openPage(page);
  expect(await hostsOf(page)).toEqual([]);
  const result = await page.evaluate(() =>
    fetch('/plugins/alice.demo/1.0.0/~1/page.js').then(
      () => 'reached',
      () => 'aborted',
    ),
  );
  expect(result).toBe('aborted');
});
