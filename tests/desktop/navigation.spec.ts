import { expect, test, type Page } from '@playwright/test';
import { DesktopUnderTest } from './desktop-app.ts';

// 需求 0093：主窗口不离开应用自己的页面。拖放导航用自动化测不出来（经 CDP 拖进来的从不导航），这里测的是主进程那层兜底：
// 页面自己要跳到外面也不跳。跳到本机一个没人听的端口：不走外网，没拦住的话会跳到出错页
const OUTSIDE = 'http://127.0.0.1:9/';
// 真跳的话，发出后很快就开始；等这么久没动静就是没跳
const NAVIGATION_WAIT_MS = 2000;

const desktop = new DesktopUnderTest();

test.beforeEach(() => desktop.setUp());
test.afterEach(() => desktop.tearDown());

/** 在页面里换地址，返回窗口有没有跳。放到下一轮再换：真跳走的话 evaluate 等不到返回。 */
async function navigateFromPage(page: Page, url: string): Promise<boolean> {
  const navigated = page
    .waitForEvent('framenavigated', { timeout: NAVIGATION_WAIT_MS })
    .then(() => true)
    .catch(() => false);
  await page.evaluate((target) => {
    setTimeout(() => {
      window.location.href = target;
    });
  }, url);
  return navigated;
}

test('页面要跳到外面的地址：不跳，还是这个应用；重新加载照旧能用', async () => {
  const { window } = await desktop.launch();
  const pageUrl = window.url();
  expect(await navigateFromPage(window, OUTSIDE)).toBe(false);
  expect(window.url()).toBe(pageUrl);
  await window.reload();
  await expect(window.locator('body')).toHaveAttribute('data-ready', 'true');
  expect(window.url()).toBe(pageUrl);
});
