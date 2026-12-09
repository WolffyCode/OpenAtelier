import { expect, test } from '@playwright/test';
import { startHostProcess } from '@openatelier/testkit/node';
import { WorkbenchPage, WITHOUT_SCROLLING } from './canvas-shell/workbench-page.ts';
import {
  exerciseClipboardCopy,
  installClipboardProbe,
  openClipboardCounter,
} from './clipboard-page.ts';
import { StoragePage } from './storage/storage-page.ts';
import { attachHost, LINK_HOST_ENTRY } from './plugin-link/link-page.ts';

test.use({ locale: 'zh-CN' });
test.beforeEach(async ({ context }) => installClipboardProbe(context));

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

test('前面排着一条没跑完的命令时点拷贝计数：当场在这次点击里写进剪贴板，不排在它后面（需求 0165）', async ({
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
    const card = await openClipboardCounter(page, host);
    const tabId = await card.locator('[data-sole-tab-id]').getAttribute('data-sole-tab-id');
    // 不等它：它占着这张卡的命令队列，到卡关掉为止
    await page.evaluate((id) => {
      void globalThis.openatelierTest?.dispatchTab(id ?? '', 'holdQueue', {});
    }, tabId);
    await card.getByRole('button', { name: '拷贝计数' }).click(WITHOUT_SCROLLING);
    await expect(page.locator('body')).toHaveAttribute('data-clipboard-written', '0');
    await expect(page.locator('body')).toHaveAttribute('data-clipboard-trusted-task', 'true');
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

test('只读窗口允许拷贝计数，仍禁止加一', async ({ page, context, browserName }) => {
  if (browserName === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  }
  const host = await startHostProcess({ entry: LINK_HOST_ENTRY });
  try {
    const first = new StoragePage(page);
    await first.open();
    await openClipboardCounter(page, host);
    await first.settle();
    const second = await first.openAnotherTab();
    try {
      await second.expectStatus({ mode: 'read-only', reason: 'other-tab' });
      await attachHost(second.page, host);
      const card = second.page.getByRole('group', { name: '这张卡', exact: true });
      await expect(card.getByRole('status', { name: '后台计数' })).toHaveText('0');
      const copy = card.getByRole('button', { name: '拷贝计数' });
      await expect(copy).toBeEnabled();
      await expect(card.getByRole('button', { name: '加一' })).toBeDisabled();
      await copy.click(WITHOUT_SCROLLING);
      await expect(second.page.locator('body')).toHaveAttribute('data-clipboard-written', '0');
      if (browserName === 'chromium') {
        expect(await second.page.evaluate(() => navigator.clipboard.readText())).toBe('0');
      }
    } finally {
      await second.page.close();
    }
  } finally {
    await host.stop();
  }
});

test('合成点击不能通过可信点击任务的断言，即使 evaluate 自带激活', async ({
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
    await openClipboardCounter(page, host);
    await page.evaluate(() => {
      const button = [...document.querySelectorAll('button')].find(
        (candidate) => candidate.textContent === '拷贝计数',
      );
      if (button === undefined) {
        throw new Error('没有拷贝按钮');
      }
      HTMLElement.prototype.click.call(button);
    });
    await expect(page.locator('body')).toHaveAttribute('data-clipboard-trusted-task', 'false');
  } finally {
    await host.stop();
  }
});

test('真实点击后多隔一个宏任务也不能通过同任务的断言', async ({ page, context, browserName }) => {
  if (browserName === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  }
  const host = await startHostProcess({ entry: LINK_HOST_ENTRY });
  try {
    await new WorkbenchPage(page).open();
    const card = await openClipboardCounter(page, host);
    await page.evaluate(() => {
      const original = navigator.clipboard.writeText.bind(navigator.clipboard);
      navigator.clipboard.writeText = (text) =>
        new Promise<void>((resolve, reject) => {
          setTimeout(() => {
            original(text).then(resolve, reject);
          }, 0);
        });
    });
    await card.getByRole('button', { name: '拷贝计数' }).click(WITHOUT_SCROLLING);
    await expect(page.locator('body')).toHaveAttribute('data-clipboard-trusted-task', 'false');
  } finally {
    await host.stop();
  }
});
