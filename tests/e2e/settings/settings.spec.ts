import { expect, test } from '@playwright/test';
import type { HostProcess } from '@openatelier/testkit/node';
import { installPointerLog } from '../canvas-shell/synced-mouse.ts';
import { CARD_GAP, CARDS, WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import { connectHost } from '@openatelier/testkit/e2e';
import { HOST_START_TIMEOUT_MS } from '../file-picker/picker-page.ts';
import { openConfigCard } from './config-card.ts';
import { startPluginsHost } from './plugins-host.ts';
import { openConnectedSettings, SettingsUnderTest } from './settings-page.ts';

test.use({ locale: 'zh-CN' });

// 往右开五张以后整排比窗口宽得多，第一张卡该一直在原处
const DEEP_PATH = ['B', 'C', 'A', 'B'] as const;
// 设置面板离窗口四边至少 56（设置界面重新设计第 3.1 节）
const PANEL_WINDOW_GAP = 56;
const MAC_KEYS = { openSettings: 'Meta+,', search: 'Meta+f', newCard: 'Meta+d', close: 'Meta+w' };

test.describe('设置（需求 0048）', () => {
  test('点设置打开、按 ⌘, 回来：画布的镜头和没发的字都在，布局没变', async ({ page }) => {
    const settings = new SettingsUnderTest(page);
    const { workbench } = settings;
    await workbench.open();
    const note = await workbench.placeCard(CARDS.note, { x: 160, y: 0, w: 308, h: 308 });
    await workbench.placeFarCard(CARDS.counter, { x: 3600, y: 0, w: 228, h: 228 });
    await workbench.card(note.cardId).getByRole('textbox').click(WITHOUT_SCROLLING);
    await page.keyboard.type('还没写完');
    const camera = { x: 57, y: -20, zoom: 0.9 };
    await workbench.setCamera(camera);
    const cardsBefore = (await workbench.canvas()).cards;

    await settings.gearButton.click(WITHOUT_SCROLLING);
    await expect(settings.region).toBeVisible();
    // 设置浮在画布上（需求 0219）：画布还挂着，但整块 inert，点不到也走不进
    await expect(
      page.locator('[inert]').filter({ has: page.locator('[data-canvas-area]') }),
    ).toHaveCount(1);
    await expect(page.getByRole('dialog', { name: '设置' })).toBeVisible();
    expect(await workbench.isTabActive(note.tabId)).toBe(false);
    await page.keyboard.press(MAC_KEYS.newCard);
    await page.keyboard.press(MAC_KEYS.close);
    await expect(settings.region).toBeVisible();

    await page.keyboard.press(MAC_KEYS.openSettings);
    await expect(workbench.card(note.cardId).getByRole('textbox')).toHaveValue('还没写完');
    await expect.poll(() => workbench.camera()).toEqual(camera);
    expect((await workbench.canvas()).cards).toEqual(cardsBefore);
    expect(await workbench.errors()).toEqual([]);
  });

  test('设置浮在压暗的画布上（需求 0219）：离窗口四边至少 56，点暗处回到画布', async ({ page }) => {
    const settings = new SettingsUnderTest(page);
    await settings.open();
    const panel = page.getByRole('dialog', { name: '设置' });
    await expect.poll(() => panel.evaluate((element) => element.getAnimations().length)).toBe(0);
    const box = await panel.boundingBox();
    const viewport = page.viewportSize();
    expect(box).not.toBeNull();
    expect(viewport).not.toBeNull();
    if (box === null || viewport === null) {
      return;
    }
    expect(box.x).toBeGreaterThanOrEqual(PANEL_WINDOW_GAP);
    expect(box.y).toBeGreaterThanOrEqual(PANEL_WINDOW_GAP);
    expect(viewport.width - box.x - box.width).toBeGreaterThanOrEqual(PANEL_WINDOW_GAP);
    expect(viewport.height - box.y - box.height).toBeGreaterThanOrEqual(PANEL_WINDOW_GAP);
    // 左边正中那一条暗处：浮岛停在右下角，这里只有压暗层
    await settings.workbench.mouse.click(PANEL_WINDOW_GAP / 2, viewport.height / 2);
    await expect(settings.region).toHaveCount(0);
    await expect(settings.workbench.canvasArea).toBeVisible();
  });

  test('系统组是「通用」「外观」「快捷键」「插件」，「组件」暂时为空；快捷键从声明列出来，按键能搜到', async ({
    page,
  }) => {
    const settings = new SettingsUnderTest(page);
    await settings.open();
    await expect(settings.tabs.getByRole('button')).toHaveText(['通用', '外观', '快捷键', '插件']);
    await expect(settings.tabs.getByText('暂时为空')).toBeVisible();
    await expect(settings.card('通用').getByText('Apache-2.0')).toBeVisible();

    await settings.selectTab('快捷键');
    await expect(settings.card('快捷键').getByRole('region', { name: '外壳' })).toContainText(
      '在右边插一张卡⌘D',
    );
    await settings.openShortcuts('agent对话树');
    await expect(settings.card('agent对话树')).toContainText('归档');
    await expect(settings.card('外壳')).toHaveCount(0);

    await page.keyboard.press(MAC_KEYS.search);
    await expect(settings.searchBox).toBeFocused();
    await page.keyboard.type('⌘W');
    await expect(
      settings.card('搜索结果').getByRole('row').filter({ hasText: '关页签' }),
    ).toContainText('快捷键 › 外壳');
    await page.keyboard.press('Enter');
    await expect(settings.shortcutRow('外壳', '关页签')).toContainText('⌘W');
    await expect(settings.shortcutRow('外壳', '关页签')).toBeInViewport();
    await expect(settings.searchBox).toHaveValue('');
  });

  // 设置夹具页签插件要经本机 host 启用、停用（需求 0111）：接上测试 host，手改 config/plugins.json
  test.describe('插件登记的设置页签', () => {
    let pluginsHost: HostProcess;

    test.beforeEach(async () => {
      test.setTimeout(HOST_START_TIMEOUT_MS * 2);
      pluginsHost = await startPluginsHost();
    });

    test.afterEach(async () => {
      await pluginsHost.stop();
    });

    test('装上一个登记了设置的插件：三种页签都照写的摆；停用就没了，正看着的回到「通用」', async ({
      page,
    }) => {
      const settings = await openConnectedSettings(page, pluginsHost);
      await settings.enableFixtureTabs(pluginsHost);
      await expect(settings.tabs.getByRole('button')).toHaveText([
        '通用',
        '外观',
        '快捷键',
        '插件',
        '自己摆',
        '往右开',
        '一张卡',
      ]);
      for (const title of ['自己摆', '往右开', '一张卡']) {
        await expect(settings.tab(title).locator('xpath=preceding-sibling::h2[1]')).toHaveText(
          '组件',
        );
      }
      await settings.selectTab('一张卡');
      const toggle = settings.card('一张卡').getByRole('switch', { name: '测试开关' });
      await expect(toggle).toHaveAttribute('aria-checked', 'false');
      await toggle.click(WITHOUT_SCROLLING);
      await expect(toggle).toHaveAttribute('aria-checked', 'true');

      await settings.selectTab('自己摆');
      await settings.settled();
      expect(await settings.cardTitles()).toEqual(['左边', '右上', '右下']);
      const left = await settings.workbench.boxOf(settings.card('左边'));
      const top = await settings.workbench.boxOf(settings.card('右上'));
      const bottom = await settings.workbench.boxOf(settings.card('右下'));
      expect(top.x).toBeCloseTo(left.x + left.width + CARD_GAP, 0);
      expect(bottom.x).toBe(top.x);
      expect(bottom.y).toBeCloseTo(top.y + top.height + CARD_GAP, 0);

      // 一张卡的视图出错，只有那一张提示
      await settings
        .card('右下')
        .getByRole('button', { name: '弄坏这张卡' })
        .click(WITHOUT_SCROLLING);
      await expect(settings.card('右下').getByRole('alert')).toContainText('内容出错了');
      await expect(settings.card('右上').getByRole('switch')).toBeVisible();

      await settings.disableFixtureTabs(pluginsHost);
      await expect(settings.tabs.getByRole('button')).toHaveText([
        '通用',
        '外观',
        '快捷键',
        '插件',
      ]);
      await expect(settings.tab('通用')).toHaveAttribute('aria-current', 'true');
      expect(await settings.cardTitles()).toEqual(['通用']);
    });

    test('往右开五张：最后一张露全、右边留出间距，第一张钉在左边；Esc 一张张收，收完离开', async ({
      page,
    }) => {
      // 后面要用 WorkbenchPage 的 mouse 横着滚：打开页面之前装好指针事件的记录
      await installPointerLog(page);
      const settings = await openConnectedSettings(page, pluginsHost);
      const { workbench } = settings;
      await settings.enableFixtureTabs(pluginsHost);
      await settings.selectTab('往右开');
      const navBefore = await workbench.boxOf(settings.tabs);
      let path = 'A';
      for (const item of DEEP_PATH) {
        await settings.openNext(path, item);
        path += item;
      }
      const region = await workbench.boxOf(settings.region);
      const last = await workbench.boxOf(settings.card(path));
      expect(region.x + region.width - (last.x + last.width)).toBeCloseTo(CARD_GAP, 0);
      expect(await workbench.boxOf(settings.tabs)).toEqual(navBefore);

      // 设置浮在面板里（需求 0219），面板最宽 1080：前面的卡滚到了左栏后面。像用户那样按住 Shift 横着滚回去（需求 0082），让「ABC」整张露出来
      const hidden = await workbench.boxOf(settings.card('ABC'));
      const nav = await workbench.boxOf(settings.tabs);
      await workbench.mouse.move(last.x + last.width / 2, last.y + last.height / 2);
      await page.keyboard.down('Shift');
      await workbench.mouse.wheel(hidden.x - (nav.x + nav.width + CARD_GAP), 0);
      await page.keyboard.up('Shift');
      await settings.settled();
      expect((await workbench.boxOf(settings.card('ABC'))).x).toBeGreaterThanOrEqual(
        nav.x + nav.width,
      );

      // 点前面卡里的另一项，后面的都换掉
      await settings
        .card('ABC')
        .getByRole('button', { name: 'C', exact: true })
        .click(WITHOUT_SCROLLING);
      await expect.poll(() => settings.cardTitles()).toEqual(['往右开', 'A', 'AB', 'ABC', 'ABCC']);
      for (const expected of [
        ['往右开', 'A', 'AB', 'ABC'],
        ['往右开', 'A', 'AB'],
        ['往右开', 'A'],
      ]) {
        await page.keyboard.press('Escape');
        await expect.poll(() => settings.cardTitles()).toEqual(expected);
      }
      await page.keyboard.press('Escape');
      await expect(settings.region).toHaveCount(0);
      await expect(workbench.canvasArea).toBeVisible();
    });
  });

  test('一张画布都没有时也能打开设置', async ({ page }) => {
    const settings = new SettingsUnderTest(page);
    const { workbench } = settings;
    await workbench.open();
    const { activeCanvasId } = await workbench.canvasList();
    await workbench.dispatchCanvasList('deleteCanvas', { canvasId: activeCanvasId });
    await expect(page.getByText('还没有画布')).toBeVisible();
    await page.keyboard.press(MAC_KEYS.openSettings);
    await expect(settings.searchBox).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByText('还没有画布')).toBeVisible();
  });
});

// 设置夹具的开关要写进 host 的配置：host 没了就写不进去，失败写在卡内、不冒成没人接的错误（需求 0109）
test('插件配置写入失败显示在卡内，不产生未处理错误', async ({ page }) => {
  test.setTimeout(HOST_START_TIMEOUT_MS * 2);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const host = await startPluginsHost();
  try {
    await connectHost(page, host);
    const card = await openConfigCard(page);
    await host.stop();
    await expect
      .poll(() => page.evaluate(() => globalThis.openatelierTest?.hosts.list()[0]?.state))
      .toBe('offline');
    const toggle = card.getByRole('switch', { name: '配置开关' });
    await toggle.click(WITHOUT_SCROLLING);
    await expect(card.getByRole('alert')).toContainText('设置没有保存');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(errors).toEqual([]);
  } finally {
    await host.stop();
  }
});
