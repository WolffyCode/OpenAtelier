import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { createCard } from '@openatelier/testkit/e2e';
import {
  installPluginFixture,
  PLUGIN_SOURCES,
  removePluginHome,
  startHostProcess,
  type HostProcess,
} from '@openatelier/testkit/node';
import { WorkbenchPage, WITHOUT_SCROLLING } from './canvas-shell/workbench-page.ts';

/** 计数卡那个夹具插件。 */
export const DEMO_BACKEND_ID = 'alice.demo-backend';

// 只挂示例服务的测试入口：插件都从插件仓读，这里只装着 demo-backend
const COUNTER_HOST_ENTRY = new URL('../../apps/host/src/testing/example-host.ts', import.meta.url);

/**
 * 起一台插件仓里装着 demo-backend 的真实 host（计数卡的后台部分在它那里，前端部分编在测试构建里，需求 0242）；
 * stop 时连数据目录一起删。
 */
export async function startCounterHost(): Promise<HostProcess> {
  const home = await mkdtemp(join(tmpdir(), 'openatelier-counter-host-'));
  await installPluginFixture({ source: PLUGIN_SOURCES.demoBackend, home });
  const host = await startHostProcess({ entry: COUNTER_HOST_ENTRY, home });
  return {
    ...host,
    async stop() {
      const exit = await host.stop();
      await removePluginHome(home);
      return exit;
    },
  };
}

/** 把测试 host 接进已经打开的页面（不当本机 host），等它在线。 */
export async function attachHost(page: Page, host: HostProcess): Promise<void> {
  await page.evaluate((endpoint) => globalThis.openatelierTest?.hosts.add(endpoint), {
    address: host.url,
    credential: host.credential,
  });
  await expect
    .poll(() =>
      page.evaluate(
        (id) => globalThis.openatelierTest?.hosts.list().find((info) => info.hostId === id)?.state,
        host.hostId,
      ),
    )
    .toBe('online');
}

/** 从真实画布命令打开计数卡；只用计数插件，不依赖其他示例卡片。 */
export async function openClipboardCounter(page: Page, host: HostProcess) {
  await attachHost(page, host);
  const workbench = new WorkbenchPage(page);
  const created = await createCard(
    page,
    {
      kind: 'content',
      component: `${DEMO_BACKEND_ID}/counter`,
      params: { hostId: host.hostId },
    },
    { w: 10, h: 8 },
  );
  await workbench.expectCardAt(created.cardId, await workbench.rectOf(created.cardId));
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
