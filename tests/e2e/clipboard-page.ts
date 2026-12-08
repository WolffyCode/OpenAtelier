import { expect, type Page } from '@playwright/test';
import { z } from '@openatelier/sdk';
import type { HostProcess } from '@openatelier/testkit/node';
import { WorkbenchPage, WITHOUT_SCROLLING } from './canvas-shell/workbench-page.ts';
import { attachHost } from './plugin-link/link-page.ts';

/** 从真实画布命令打开计数卡；只用计数插件，不依赖其他示例卡片。 */
export async function openClipboardCounter(page: Page, host: HostProcess) {
  await attachHost(page, host);
  const workbench = new WorkbenchPage(page);
  const created = z.object({ cardId: z.string() }).parse(
    await workbench.dispatchCanvas('createCard', {
      tab: {
        kind: 'content',
        component: 'alice.demo-backend/counter',
        params: { hostId: host.hostId },
      },
      size: { w: 10, h: 8 },
      viewCol: 0,
    }),
  );
  await workbench.expectCardAt(created.cardId, { col: 0, row: 0, w: 10, h: 8 });
  const card = workbench.card(created.cardId);
  await expect(card.getByRole('status', { name: '后台计数' })).toHaveText('0');
  return card;
}

/** 观察真实原生写入，不替换结果；检查原生调用仍在可信点击的任务内。 */
export async function exerciseClipboardCopy(page: Page, host: HostProcess): Promise<void> {
  const card = await openClipboardCounter(page, host);
  await card.getByRole('button', { name: '拷贝计数' }).click(WITHOUT_SCROLLING);
  await expect(page.locator('body')).toHaveAttribute('data-clipboard-written', '0');
  await expect(page.locator('body')).toHaveAttribute('data-clipboard-active', 'true');
  await expect(page.locator('body')).toHaveAttribute('data-clipboard-trusted-task', 'true');
}

/** 在导航前安装；由可信点击的任务标记验证来源，不把 evaluate 的激活当成用户点击。 */
export async function installClipboardProbe(page: Pick<Page, 'addInitScript'>): Promise<void> {
  await page.addInitScript(() => {
    let isTrustedClickTask = false;
    document.addEventListener(
      'click',
      (event) => {
        isTrustedClickTask = event.isTrusted;
        if (event.isTrusted) {
          setTimeout(() => {
            isTrustedClickTask = false;
          }, 0);
        }
      },
      true,
    );
    const original = navigator.clipboard?.writeText.bind(navigator.clipboard);
    if (original === undefined) {
      return;
    }
    navigator.clipboard.writeText = (text) => {
      document.body.dataset.clipboardTrustedTask = String(isTrustedClickTask);
      document.body.dataset.clipboardActive = String(navigator.userActivation.isActive);
      return original(text).then(() => {
        document.body.dataset.clipboardWritten = text;
      });
    };
  });
}
