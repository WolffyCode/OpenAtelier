import { expect, test } from '@playwright/test';
import { CARD_GAP, DEMO, WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import { SettingsUnderTest } from './settings-page.ts';

test.use({ locale: 'zh-CN' });

// 往右开五张以后整排比窗口宽得多，第一张卡该一直在原处
const DEEP_PATH = ['B', 'C', 'A', 'B'] as const;
const MAC_KEYS = { openSettings: 'Meta+,', search: 'Meta+f', newCard: 'Meta+d', close: 'Meta+w' };

test.describe('设置（需求 0048）', () => {
  test('点设置打开、按 ⌘, 回来：画布的滚动位置和没发的字都在，布局没变', async ({ page }) => {
    const settings = new SettingsUnderTest(page);
    const { workbench } = settings;
    await workbench.open();
    const note = await workbench.placeCard(DEMO.note, { col: 4, row: 0, w: 8, h: 8 });
    await workbench.placeFarCard(DEMO.counter, { col: 90, row: 0, w: 6, h: 6 });
    await workbench.card(note.cardId).getByRole('textbox').click(WITHOUT_SCROLLING);
    await page.keyboard.type('还没写完');
    await workbench.scrollTo(57);
    const scrollLeft = await workbench.settledScrollLeft();
    const cardsBefore = (await workbench.canvas()).cards;

    await settings.railButton.click(WITHOUT_SCROLLING);
    await expect(settings.region).toBeVisible();
    await expect(workbench.canvasArea).toHaveCount(0);
    expect(await workbench.isTabActive(note.tabId)).toBe(false);
    await page.keyboard.press(MAC_KEYS.newCard);
    await page.keyboard.press(MAC_KEYS.close);
    await expect(settings.region).toBeVisible();

    await page.keyboard.press(MAC_KEYS.openSettings);
    await expect(workbench.card(note.cardId).getByRole('textbox')).toHaveValue('还没写完');
    expect(await workbench.settledScrollLeft()).toBe(scrollLeft);
    expect((await workbench.canvas()).cards).toEqual(cardsBefore);
    expect(await workbench.errors()).toEqual([]);
  });

  test('系统组是「通用」「外观」「快捷键」，「组件」暂时为空；快捷键从声明列出来，按键能搜到', async ({
    page,
  }) => {
    const settings = new SettingsUnderTest(page);
    await settings.open();
    await expect(settings.tabs.getByRole('button')).toHaveText(['通用', '外观', '快捷键']);
    await expect(settings.tabs.getByText('暂时为空')).toBeVisible();
    await expect(settings.card('通用').getByText('Apache-2.0')).toBeVisible();

    await settings.selectTab('快捷键');
    await expect(settings.card('快捷键').getByRole('region', { name: '外壳' })).toContainText(
      '在右边插一张卡⌘D',
    );
    await settings.openShortcuts('对话树');
    await expect(settings.card('对话树')).toContainText('归档');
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

  test('装上一个登记了设置的插件：三种页签都照写的摆；卸掉就没了，正看着的回到「通用」', async ({
    page,
  }) => {
    const settings = new SettingsUnderTest(page);
    await settings.open();
    await settings.installDemoTabs();
    await expect(settings.tabs.getByRole('button')).toHaveText([
      '通用',
      '外观',
      '快捷键',
      '自己摆',
      '往右开',
      '一张卡',
    ]);
    await settings.selectTab('一张卡');
    const toggle = settings.card('一张卡').getByRole('switch', { name: '边写边匹配' });
    await expect(toggle).toHaveAttribute('aria-checked', 'false');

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

    await settings.uninstallDemoTabs();
    await expect(settings.tabs.getByRole('button')).toHaveText(['通用', '外观', '快捷键']);
    await expect(settings.tab('通用')).toHaveAttribute('aria-current', 'true');
    expect(await settings.cardTitles()).toEqual(['通用']);
  });

  test('往右开五张：最后一张露全、右边留出间距，第一张钉在左边；Esc 一张张收，收完离开', async ({
    page,
  }) => {
    const settings = new SettingsUnderTest(page);
    const { workbench } = settings;
    await settings.open();
    await settings.installDemoTabs();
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
    await expect(workbench.canvasArea).toBeVisible();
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

test('示例设置写入失败显示在卡内，不产生未处理错误', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const settings = new SettingsUnderTest(page);
  await settings.open();
  await settings.installDemoTabs();
  await settings.selectTab('一张卡');
  const card = settings.card('一张卡');
  const toggle = card.getByRole('switch', { name: '边写边匹配' });
  await toggle.click(WITHOUT_SCROLLING);
  await expect(card.getByRole('alert')).toContainText('设置没有保存');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  expect(errors).toEqual([]);
});
