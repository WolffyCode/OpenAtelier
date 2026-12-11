// 运行中装上、更新、停用以后画布跟着变（需求 0255，设计验收 4、10、11、19 的界面那半）：签了名的演示服务、演示卡现打成包，
// 放进插件仓或发到假插件市场，经 host 的 openatelier.shell/plugins 真的装、更新、停用（像「界面插件」页签那样），只从页面上看结果
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectHost } from '@openatelier/testkit/e2e';
import {
  DEMO_CARD_V2,
  DEMO_SERVICE_V2,
  packPluginFixture,
  startPluginMarket,
  TEST_SIGNING_KEY_PEM,
  type HostProcess,
  type PlacedPluginRequest,
  type PluginMarket,
} from '@openatelier/testkit/node';
import { z } from '@openatelier/sdk';
import { expect, test } from '@playwright/test';
import { WorkbenchPage } from '../canvas-shell/workbench-page.ts';
import {
  AT,
  CARD_V1,
  createDemoCard,
  DEMO_CARD,
  recordDemoCardPageFiles,
  sendEcho,
  SERVICE_V1,
  TEST_TIMEOUT_MS,
  V2,
  withDemoHost,
} from './demo-card-page.ts';
import { openPluginControl, type PluginControl } from './plugin-control.ts';

const DEMO_SERVICE = 'openatelier.demo-service';
const SERVICE_V2: PlacedPluginRequest = { ...SERVICE_V1, version: V2, overlay: DEMO_SERVICE_V2 };
const CARD_V2: PlacedPluginRequest = { ...CARD_V1, version: V2, overlay: DEMO_CARD_V2 };
const KEPT_TEXT = '更新前写的字';
// 演示卡模型里只在内存的两样：模型重建了起来的时间会变、计数归零
const modelLifeSchema = z.object({ startedAt: z.string(), count: z.number() });

test.describe.configure({ timeout: TEST_TIMEOUT_MS });
// 断言按中文文案找：浏览器语言定成中文
test.use({ locale: 'zh-CN' });

/**
 * 插件仓里放好 `placed`、假市场上发好 `published`（id 和现打的包），起 host 连上假市场，页面连上它，跑完 `work` 收掉。
 */
async function withMarket(
  setup: {
    readonly placed: readonly PlacedPluginRequest[];
    readonly published: readonly (PlacedPluginRequest & { readonly id: string })[];
  },
  work: (host: HostProcess, control: PluginControl) => Promise<void>,
): Promise<void> {
  const packages = await mkdtemp(join(tmpdir(), 'oa-e2e-market-'));
  let market: PluginMarket | undefined;
  try {
    market = await startPluginMarket();
    const published = [];
    for (const plugin of setup.published) {
      const packed = await packPluginFixture({
        source: plugin.source,
        version: plugin.version ?? V2,
        outDirectory: join(packages, plugin.id),
        ...(plugin.overlay === undefined ? {} : { overlay: plugin.overlay }),
        signingKeyPem: TEST_SIGNING_KEY_PEM,
      });
      published.push({ id: plugin.id, file: packed.file });
    }
    await market.publish(published);
    await withDemoHost(
      setup.placed,
      async (host) => {
        const control = await openPluginControl(host);
        try {
          await work(host, control);
        } finally {
          control.close();
        }
      },
      market,
    );
  } finally {
    await market?.close();
    await rm(packages, { recursive: true, force: true });
  }
}

test('运行中从市场装上演示卡：不重启，宫格里多了「演示卡」，代码没跑（验收 4 的界面那半）', async ({
  page,
}) => {
  const published = [
    { ...SERVICE_V1, id: DEMO_SERVICE },
    { ...CARD_V1, id: DEMO_CARD },
  ];
  await withMarket({ placed: [], published }, async (host, control) => {
    const pageFiles = recordDemoCardPageFiles(page);
    await connectHost(page, host);
    const workbench = new WorkbenchPage(page);
    const cardId = await workbench.createBlankCardByRightClick(AT);
    const tile = workbench.card(cardId).getByRole('button', { name: '演示卡', exact: true });
    await expect(tile).toHaveCount(0);
    await control.confirmed('install', [DEMO_CARD]);
    await expect(tile).toBeVisible();
    expect(pageFiles()).toBe(0);
  });
});

test('更新演示服务：演示卡不重建（起来的时间、计数不变），状态回到 online，ticks 接着跳（验收 10 的界面那半）', async ({
  page,
}) => {
  const published = [{ ...SERVICE_V2, id: DEMO_SERVICE }];
  await withMarket({ placed: [SERVICE_V1, CARD_V1], published }, async (host, control) => {
    await connectHost(page, host);
    const cardId = await createDemoCard(page);
    const workbench = new WorkbenchPage(page);
    const card = workbench.card(cardId);
    const { activeTabId } = await workbench.cardState(cardId);
    // 计数只在内存里：模型重建就归零、起来的时间也会变
    await workbench.dispatchTab(activeTabId, 'bump', {});
    const before = modelLifeSchema.parse(await workbench.tabState(activeTabId));
    expect(before.count).toBe(1);
    await control.confirmed('update', [DEMO_SERVICE]);
    await sendEcho(page, cardId, '换了一版');
    await expect(card.getByText(`演示服务 ${V2}`)).toBeVisible();
    await expect(card.getByText('服务状态：online')).toBeVisible();
    expect(modelLifeSchema.parse(await workbench.tabState(activeTabId))).toEqual(before);
    const ticks = card.getByText(/^ticks：\d+$/);
    const ticksAfterUpdate = await ticks.textContent();
    await expect(ticks).not.toHaveText(ticksAfterUpdate ?? '');
  });
});

test('更新演示卡：卡画回来，标题「演示卡 v2」、内容还在、徽章多「星」（验收 11 的界面那半）', async ({
  page,
}) => {
  const published = [
    { ...SERVICE_V2, id: DEMO_SERVICE },
    { ...CARD_V2, id: DEMO_CARD },
  ];
  await withMarket({ placed: [SERVICE_V2, CARD_V1], published }, async (host, control) => {
    await connectHost(page, host);
    const cardId = await createDemoCard(page);
    const workbench = new WorkbenchPage(page);
    const card = workbench.card(cardId);
    const input = card.getByRole('textbox', { name: '要发的字' });
    await workbench.fillWithoutScrolling(input, KEPT_TEXT);
    await expect(card.getByLabel('徽章')).toHaveText('点');
    await control.confirmed('update', [DEMO_CARD]);
    await expect(card.getByLabel('徽章')).toHaveText('点星');
    await expect(workbench.header(cardId)).toContainText('演示卡 v2');
    await expect(input).toHaveValue(KEPT_TEXT);
  });
});

test('停用演示卡：画「演示卡 已停用」的占位、内容留着；启用后自己画回来（验收 19 的界面那半）', async ({
  page,
}) => {
  await withDemoHost([SERVICE_V1, CARD_V1], async (host) => {
    const control = await openPluginControl(host);
    try {
      await connectHost(page, host);
      const cardId = await createDemoCard(page);
      const workbench = new WorkbenchPage(page);
      const card = workbench.card(cardId);
      const input = card.getByRole('textbox', { name: '要发的字' });
      await workbench.fillWithoutScrolling(input, KEPT_TEXT);
      await control.call('setEnabled', { id: DEMO_CARD, enabled: false });
      await expect(card.getByRole('alert')).toHaveText('演示卡 已停用，启用后恢复');
      await control.call('setEnabled', { id: DEMO_CARD, enabled: true });
      await expect(input).toHaveValue(KEPT_TEXT);
    } finally {
      control.close();
    }
  });
});
