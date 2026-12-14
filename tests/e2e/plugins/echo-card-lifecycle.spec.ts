// 运行中装上、更新、停用以后画布跟着变（需求 0255，设计验收 4、10、11、19 的界面那半）：签了名的回声服务、回声卡现打成包，
// 放进插件仓或发到假插件市场，经 host 的 openatelier.shell/plugins 真的装、更新、停用（像「界面插件」页签那样），只从页面上看结果
import { connectHost } from '@openatelier/testkit/e2e';
import { z } from '@openatelier/sdk';
import { expect, test } from '@playwright/test';
import { WITHOUT_SCROLLING, WorkbenchPage } from '../canvas-shell/workbench-page.ts';
import { SettingsUnderTest } from '../settings/settings-page.ts';
import {
  AT,
  CARD_V1,
  CARD_V2,
  createEchoCard,
  ECHO_CARD,
  ECHO_SERVICE,
  sendEcho,
  SERVICE_V1,
  SERVICE_V2,
  TEST_TIMEOUT_MS,
  V2,
  withEchoHost,
  withEchoMarket,
} from './echo-card-page.ts';
import { recordPageFileImports } from './page-file-imports.ts';
import { openPluginControl } from './plugin-control.ts';
const KEPT_TEXT = '更新前写的字';
// 回声卡模型里只在内存的两样：模型重建了起来的时间会变、计数归零
const modelLifeSchema = z.object({ startedAt: z.string(), count: z.number() });

test.describe.configure({ timeout: TEST_TIMEOUT_MS });
// 断言按中文文案找：浏览器语言定成中文
test.use({ locale: 'zh-CN' });

test('运行中从市场装上回声卡：不重启，宫格里多了「回声卡」，代码没跑（验收 4 的界面那半）', async ({
  page,
}) => {
  const published = [
    { ...SERVICE_V1, id: ECHO_SERVICE },
    { ...CARD_V1, id: ECHO_CARD },
  ];
  await withEchoMarket({ placed: [], published }, async ({ host, control }) => {
    const pageFiles = recordPageFileImports(page, ECHO_CARD);
    await connectHost(page, host);
    const workbench = new WorkbenchPage(page);
    const cardId = await workbench.createBlankCardByRightClick(AT);
    const tile = workbench.card(cardId).getByRole('button', { name: '回声卡', exact: true });
    await expect(tile).toHaveCount(0);
    await control.confirmed('install', [ECHO_CARD]);
    await expect(tile).toBeVisible();
    expect(pageFiles()).toBe(0);
  });
});

test('更新回声服务：回声卡不重建（起来的时间、计数不变），状态回到 online，ticks 接着跳（验收 10 的界面那半）', async ({
  page,
}) => {
  const published = [{ ...SERVICE_V2, id: ECHO_SERVICE }];
  await withEchoMarket({ placed: [SERVICE_V1, CARD_V1], published }, async ({ host, control }) => {
    await connectHost(page, host);
    const cardId = await createEchoCard(page);
    const workbench = new WorkbenchPage(page);
    const card = workbench.card(cardId);
    const { activeTabId } = await workbench.cardState(cardId);
    // 计数只在内存里：模型重建就归零、起来的时间也会变
    await workbench.dispatchTab(activeTabId, 'bump', {});
    const before = modelLifeSchema.parse(await workbench.tabState(activeTabId));
    expect(before.count).toBe(1);
    await control.confirmed('update', [ECHO_SERVICE]);
    await sendEcho(page, cardId, '换了一版');
    await expect(card.getByText(`回声服务 ${V2}`)).toBeVisible();
    await expect(card.getByText('服务状态：online')).toBeVisible();
    expect(modelLifeSchema.parse(await workbench.tabState(activeTabId))).toEqual(before);
    const ticks = card.getByText(/^ticks：\d+$/);
    const ticksAfterUpdate = await ticks.textContent();
    await expect(ticks).not.toHaveText(ticksAfterUpdate ?? '');
  });
});

test('更新回声卡：卡画回来，标题「回声卡 v2」、内容还在、徽章多「星」（验收 11 的界面那半）', async ({
  page,
}) => {
  const published = [
    { ...SERVICE_V2, id: ECHO_SERVICE },
    { ...CARD_V2, id: ECHO_CARD },
  ];
  await withEchoMarket({ placed: [SERVICE_V2, CARD_V1], published }, async ({ host, control }) => {
    await connectHost(page, host);
    const cardId = await createEchoCard(page);
    const workbench = new WorkbenchPage(page);
    const card = workbench.card(cardId);
    const input = card.getByRole('textbox', { name: '要发的字' });
    await workbench.fillWithoutScrolling(input, KEPT_TEXT);
    await expect(card.getByLabel('徽章')).toHaveText('点');
    await control.confirmed('update', [ECHO_CARD]);
    await expect(card.getByLabel('徽章')).toHaveText('点星');
    await expect(workbench.header(cardId)).toContainText('回声卡 v2');
    await expect(input).toHaveValue(KEPT_TEXT);
  });
});

test('停用回声卡：画「回声卡 已停用」的占位、内容留着；启用后自己画回来（验收 19 的界面那半）', async ({
  page,
}) => {
  await withEchoHost([SERVICE_V1, CARD_V1], async (host) => {
    const control = await openPluginControl(host);
    try {
      await connectHost(page, host);
      const cardId = await createEchoCard(page);
      const workbench = new WorkbenchPage(page);
      const card = workbench.card(cardId);
      const input = card.getByRole('textbox', { name: '要发的字' });
      await workbench.fillWithoutScrolling(input, KEPT_TEXT);
      await control.call('setEnabled', { id: ECHO_CARD, enabled: false });
      await expect(card.getByRole('alert')).toHaveText('回声卡 已停用，启用后恢复');
      await control.call('setEnabled', { id: ECHO_CARD, enabled: true });
      await expect(input).toHaveValue(KEPT_TEXT);
    } finally {
      control.close();
    }
  });
});

test('卸载回声卡：画布上它的卡变成「需要插件 回声卡（已卸载）」、内容留着；点卡上的「安装」打开到设置里装的那一步，亲手确认后按存着的内容画回来（验收 35 的界面那半，需求 0260）', async ({
  page,
}) => {
  const published = [
    { ...SERVICE_V1, id: ECHO_SERVICE },
    { ...CARD_V1, id: ECHO_CARD },
  ];
  await withEchoMarket({ placed: [SERVICE_V1, CARD_V1], published }, async ({ host, control }) => {
    await connectHost(page, host);
    const cardId = await createEchoCard(page);
    const workbench = new WorkbenchPage(page);
    const card = workbench.card(cardId);
    const input = card.getByRole('textbox', { name: '要发的字' });
    await workbench.fillWithoutScrolling(input, KEPT_TEXT);
    await control.call('check', {});

    await control.uninstalled(ECHO_CARD);

    const placeholder = card.getByRole('alert');
    await expect(placeholder.getByText('需要插件 回声卡（已卸载）', { exact: true })).toBeVisible();
    await placeholder.getByRole('button', { name: '安装' }).click(WITHOUT_SCROLLING);
    const settings = new SettingsUnderTest(page);
    const step = settings.layer('安装、更新');
    const confirm = step.getByRole('button', { name: '安装', exact: true });
    await expect(confirm).toBeEnabled();
    await confirm.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await confirm.click(WITHOUT_SCROLLING);
    await expect(step.getByText('已经生效 · 没有重启软件')).toBeVisible();
    // 设置浮在画布上、开着时画布上的页签不画：关掉设置再看那张卡
    await settings.gearButton.click(WITHOUT_SCROLLING);
    await expect(settings.region).toBeHidden();
    await expect(input).toHaveValue(KEPT_TEXT);
  });
});
