import { expect, test } from '@playwright/test';
import { startHostProcess } from '@openatelier/testkit/node';
import { WorkbenchPage, WITHOUT_SCROLLING } from './canvas-shell/workbench-page.ts';
import { exerciseClipboardCopy, openClipboardCounter } from './clipboard-page.ts';
import { LINK_HOST_ENTRY } from './plugin-link/link-page.ts';

test.use({ locale: 'zh-CN' });

test('点击拷贝计数：真实模型派发保留激活并写入，Chromium 读回一致', async ({
  page,
  context,
  browserName,
}) => {
  if (browserName === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  }
  const host = await startHostProcess({ entry: LINK_HOST_ENTRY });
  try {
    await new WorkbenchPage(page).open();
    await exerciseClipboardCopy(page, host);
    // WebKit 不提供自动授予 clipboard-read 的权限；写接口由原生 Promise 完成验证。
    if (browserName === 'chromium') {
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('0');
    }
  } finally {
    await host.stop();
  }
});

test('平台拒绝和不可用由模型显示失败，不假报成功', async ({ page }) => {
  const host = await startHostProcess({ entry: LINK_HOST_ENTRY });
  try {
    await new WorkbenchPage(page).open();
    const card = await openClipboardCounter(page, host);
    for (const scenario of [
      { name: 'NotAllowedError', message: '拷贝被拒绝，请检查剪贴板权限并重新点击' },
      { name: 'UnknownError', message: '拷贝失败，请重试' },
      { name: 'unavailable', message: '当前页面不能写剪贴板' },
    ]) {
      await page.evaluate((name) => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value:
            name === 'unavailable'
              ? undefined
              : {
                  writeText: () => Promise.reject(new DOMException('测试平台拒绝', name)),
                },
        });
      }, scenario.name);
      await card.getByRole('button', { name: '拷贝计数' }).click(WITHOUT_SCROLLING);
      await expect(card.getByRole('alert')).toHaveText(scenario.message);
    }
  } finally {
    await host.stop();
  }
});
