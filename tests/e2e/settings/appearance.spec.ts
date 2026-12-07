// 外观跟着配置文件、系统深浅走，首屏不闪（需求 0103）：接真 host 进程，数据目录是临时的
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { HostProcess } from '@openatelier/testkit/node';
import { connectHost, HOST_START_TIMEOUT_MS, startPickerHost } from '../file-picker/picker-page.ts';

test.use({ locale: 'zh-CN' });

// 手改存盘后 1 秒内生效（需求 0050）
const FILE_CHANGE_WAIT = { timeout: 1000 };
const LIGHT_THEME_ID = 'openatelier.core/light';
// 两套内置主题的外框色（packages/client-core/src/appearance/themes/）
const LIGHT_CHROME = '#f6f8fa';
const DARK_CHROME = '#21252b';
const STYLE_SELECTOR = 'style[data-openatelier-appearance]';
// 打包出来的主脚本：拦住它，看首屏脚本自己贴上的样子
const MAIN_SCRIPTS = '**/assets/*.js';

let host: HostProcess;

test.beforeEach(async () => {
  test.setTimeout(HOST_START_TIMEOUT_MS * 2);
  host = await startPickerHost();
});

test.afterEach(async () => {
  await host.stop();
});

async function writeAppearance(values: Record<string, unknown>): Promise<void> {
  await mkdir(join(host.home, 'config'), { recursive: true });
  await writeFile(join(host.home, 'config', 'appearance.json'), JSON.stringify(values));
}

/** 页面根上现在的 color-scheme、外框色、界面和代码字号，和外观 `<style>` 有几个。 */
function appearanceOf(page: Page): Promise<Record<string, string | number>> {
  return page.evaluate((selector) => {
    const root = getComputedStyle(document.documentElement);
    return {
      colorScheme: root.colorScheme,
      chrome: root.getPropertyValue('--oa-chrome'),
      textBase: root.getPropertyValue('--oa-text-base'),
      textCode: root.getPropertyValue('--oa-text-code'),
      styles: document.querySelectorAll(selector).length,
    };
  }, STYLE_SELECTOR);
}

test('手改 appearance.json：开着的两个页面 1 秒内都整块换；写错的项用默认；重新打开主脚本还没跑就是上次的样子', async ({
  page,
  context,
}) => {
  await connectHost(page, host);
  const otherPage = await context.newPage();
  await connectHost(otherPage, host);
  const dark = { colorScheme: 'dark', chrome: DARK_CHROME, textBase: '16px', styles: 1 };
  await expect.poll(() => appearanceOf(page)).toMatchObject(dark);

  await writeAppearance({ theme: LIGHT_THEME_ID, uiFontSize: 30, codeFontSize: 13 });
  const light = { colorScheme: 'light', chrome: LIGHT_CHROME, textBase: '16px', textCode: '13px' };
  for (const opened of [page, otherPage]) {
    await expect
      .poll(() => appearanceOf(opened), FILE_CHANGE_WAIT)
      .toMatchObject({ ...light, styles: 1 });
  }

  await page.route(MAIN_SCRIPTS, (route) => route.abort());
  await page.goto('/');
  await expect(page.locator('body')).not.toHaveAttribute('data-ready', 'true');
  expect(await appearanceOf(page)).toMatchObject({ ...light, styles: 1 });
});

test('跟随系统：系统浅色用浅色、深色用深色，切换时马上跟着换', async ({ page }) => {
  await writeAppearance({ theme: 'system' });
  await page.emulateMedia({ colorScheme: 'light' });
  await connectHost(page, host);
  await expect
    .poll(() => appearanceOf(page))
    .toMatchObject({ colorScheme: 'light', chrome: LIGHT_CHROME });

  await page.emulateMedia({ colorScheme: 'dark' });
  await expect
    .poll(() => appearanceOf(page))
    .toMatchObject({ colorScheme: 'dark', chrome: DARK_CHROME, styles: 1 });
});
