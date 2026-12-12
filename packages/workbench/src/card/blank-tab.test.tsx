import '@openatelier/ui/theme.css';
import { startWorkbench, type WorkbenchRuntime } from '@openatelier/client-core';
import { defineCardType, type CanvasId, type CardId, type TabId } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent, type Locator } from 'vitest/browser';
import { COUNTER_LABEL, registerTestCards, testCounter } from '../test-cards.tsx';
import {
  activeCanvasIdOf,
  activeCanvasOf,
  addTabOfType,
  cardLocator,
  cardRectOf,
  cardStateOf,
  placeCard,
  renderWorkbench,
  testNote,
  testWorkbenchOptions,
} from '../testing.tsx';

// 设置那边「插件」页签的 id（settings/system-tabs/plugins-tab.ts）：画布不 import 设置的代码，照它写死
const PLUGINS_TAB_ID = 'openatelier.settings/plugins-tab';
const GRID_LABEL = '选一种卡片';
// 登记表按卡片类型 id 排：counter、faulty-create、faulty-tab、faulty-view、note
const TILE_NAMES = ['计数器', '建不起来', '算不出标题', '出错的视图', '便签'];
const LONG_NAME = '一个名字特别特别特别特别特别特别长的卡片类型';
// 真实出厂卡片的全称（需求 0130）：中文一行放得下，英文最长的要折两行
const FULL_NAMES = ['agent对话框', 'agent对话树', 'Agent conversation tree', 'Agent chat box'];
const MAX_NAME_LINES = 2;
// 测试里把名字的字号调大，一格比卡还宽
const HUGE_NAME_FONT = '40px';
const toast = page.getByRole('status');
const confirmDialog = page.getByRole('alertdialog');

interface BlankCard {
  readonly runtime: WorkbenchRuntime;
  readonly canvasId: CanvasId;
  readonly cardId: CardId;
  readonly tabId: TabId;
}

/** 装好测试卡片，在左上角新增一张空白卡。 */
async function renderBlankCard(runtime?: WorkbenchRuntime): Promise<BlankCard> {
  const rendered = await renderWorkbench(runtime === undefined ? {} : { runtime });
  const canvasId = activeCanvasIdOf(rendered.runtime);
  const { cardId, tabId } = await rendered.runtime.createBlankCard({
    canvasId,
    at: { x: 12, y: 12 },
  });
  return { runtime: rendered.runtime, canvasId, cardId, tabId };
}

async function renderBlankCardWithTestCards(): Promise<BlankCard> {
  const blank = await renderBlankCard();
  registerTestCards(blank.runtime);
  return blank;
}

function gridOf(cardId: CardId): Locator {
  return cardLocator(cardId).getByRole('group', { name: GRID_LABEL });
}

function tileNames(cardId: CardId): (string | null)[] {
  return gridOf(cardId)
    .getByRole('button')
    .elements()
    .map((tile) => tile.textContent);
}

function tileTops(cardId: CardId): number[] {
  return gridOf(cardId)
    .getByRole('button')
    .elements()
    .map((tile) => Math.round(tile.getBoundingClientRect().top));
}

function namedCardType(title: string, index = 0) {
  return defineCardType({
    id: `openatelier.test/named-${index}`,
    title,
    icon: 'square',
    color: 'green',
    defaultSize: { w: 6, h: 6 },
    component: testNote.component.id,
  });
}

function longNameCardType() {
  return namedCardType(LONG_NAME);
}

function nameOf(tile: Locator): HTMLElement {
  const name = tile.element().lastElementChild;
  if (!(name instanceof HTMLElement)) {
    throw new Error('格子里没有名字');
  }
  return name;
}

// 名字排成了几行：按文字每一段的上边数
function lineCountOf(name: HTMLElement): number {
  const range = document.createRange();
  range.selectNodeContents(name);
  return new Set([...range.getClientRects()].map((line) => Math.round(line.top))).size;
}

function isClipped(name: HTMLElement): boolean {
  return name.scrollHeight > name.clientHeight || name.scrollWidth > name.clientWidth;
}

describe('空白页签的宫格', () => {
  test('每种已登记的卡片类型一格：方块是卡片类型的颜色，中间是它的图标，下面是名字', async () => {
    const { cardId } = await renderBlankCardWithTestCards();
    await expect.poll(() => tileNames(cardId)).toEqual(TILE_NAMES);
    const counterTile = gridOf(cardId).getByRole('button', { name: '计数器' }).element();
    const square = counterTile.querySelector<HTMLElement>('[data-color]');
    expect(square?.getAttribute('data-color')).toBe('blue');
    // 方块的底色就是主题里 blue 那个 token 的色值
    const blueToken = getComputedStyle(document.documentElement)
      .getPropertyValue('--oa-card-blue')
      .trim();
    const probe = document.createElement('span');
    probe.style.color = blueToken;
    document.body.append(probe);
    expect(square === null ? '' : getComputedStyle(square).backgroundColor).toBe(
      getComputedStyle(probe).color,
    );
    probe.remove();
    expect(counterTile.querySelectorAll('svg')).toHaveLength(1);
    expect(counterTile.querySelectorAll('[data-missing-icon]')).toHaveLength(0);
  });

  test('页签上显示「新页签」和宫格图标', async () => {
    const { cardId } = await renderBlankCardWithTestCards();
    await expect.element(cardLocator(cardId).getByTitle('新页签')).toBeInTheDocument();
    expect(cardLocator(cardId).element().querySelectorAll('[data-missing-icon]')).toHaveLength(0);
  });

  test('点一格：空白页签原地变成那种卡片，在页签条里的位置不变，还是当前页签，卡片大小不变', async () => {
    const { runtime } = await renderWorkbench();
    registerTestCards(runtime);
    const canvasId = activeCanvasIdOf(runtime);
    const note = await placeCard(runtime, { x: 12, y: 12, w: 348, h: 308 });
    const blank = await runtime.addBlankTab({ canvasId, cardId: note });
    await addTabOfType(runtime, { canvasId, cardId: note, cardTypeId: testCounter.cardType.id });
    await userEvent.click(cardLocator(note).getByRole('tab').nth(1));
    const rectBefore = cardRectOf(runtime, note);
    await userEvent.click(gridOf(note).getByRole('button', { name: '计数器' }));
    await expect
      .poll(() => cardStateOf(runtime, note).tabs.map((tab) => tab.kind))
      .toEqual(['content', 'content', 'content']);
    const card = cardStateOf(runtime, note);
    expect(card.tabs[1]).toEqual({
      id: blank.tabId,
      kind: 'content',
      component: testCounter.component.id,
      params: {},
    });
    expect(card.activeTabId).toBe(blank.tabId);
    expect(cardRectOf(runtime, note)).toEqual(rectBefore);
    await expect.element(cardLocator(note).getByLabelText(COUNTER_LABEL)).toHaveTextContent('0');
  });

  test('出厂卡片的全称看得全：中文一行，英文最多折两行，都不被截', async () => {
    const { runtime, cardId } = await renderBlankCard();
    FULL_NAMES.forEach((title, index) => runtime.cardTypes.register(namedCardType(title, index)));
    await expect.poll(() => tileNames(cardId)).toEqual(expect.arrayContaining(FULL_NAMES));
    const badNames = FULL_NAMES.filter((title) => {
      const name = nameOf(gridOf(cardId).getByRole('button', { name: title }));
      return isClipped(name) || lineCountOf(name) > MAX_NAME_LINES;
    });
    expect(badNames).toEqual([]);
  });

  test('名字两行还放不下时第二行末尾省略，鼠标停在这一格上显示完整的名字', async () => {
    const { runtime, cardId } = await renderBlankCard();
    runtime.cardTypes.register(longNameCardType());
    const tile = gridOf(cardId).getByRole('button', { name: LONG_NAME });
    await expect.element(tile).toHaveAttribute('title', LONG_NAME);
    const name = nameOf(tile);
    expect(getComputedStyle(name).webkitLineClamp).toBe(String(MAX_NAME_LINES));
    expect(name.scrollHeight).toBeGreaterThan(name.clientHeight);
  });

  test('名字长短不一，每格照样一样宽，图标在格子里的位置一样、同一排的图标上下对齐', async () => {
    const { runtime, cardId } = await renderBlankCard();
    const names = [...FULL_NAMES, LONG_NAME];
    names.forEach((title, index) => runtime.cardTypes.register(namedCardType(title, index)));
    await activeCanvasOf(runtime).dispatch('moveCard', {
      cardId,
      rect: { x: 12, y: 12, w: 708, h: 308 },
    });
    await expect.poll(() => tileNames(cardId)).toEqual(expect.arrayContaining(names));
    const tiles = gridOf(cardId).getByRole('button').elements();
    const widths = new Set(tiles.map((tile) => Math.round(tile.getBoundingClientRect().width)));
    expect(widths.size).toBe(1);
    const iconPlaces = tiles.map((tile) => {
      const box = tile.getBoundingClientRect();
      const icon = tile.firstElementChild?.getBoundingClientRect();
      return {
        left: Math.round((icon?.left ?? 0) - box.left),
        top: Math.round(icon?.top ?? 0),
        row: Math.round(box.top),
      };
    });
    expect(new Set(iconPlaces.map((place) => place.left)).size).toBe(1);
    for (const place of iconPlaces) {
      const rowMates = iconPlaces.filter((other) => other.row === place.row);
      expect(new Set(rowMates.map((mate) => mate.top)).size).toBe(1);
    }
  });

  test('字号调大到一格比卡还宽时，格子缩到卡那么宽，不横着溢出', async () => {
    const root = document.documentElement;
    root.style.setProperty('--oa-text-sm', HUGE_NAME_FONT);
    try {
      const { runtime, cardId } = await renderBlankCard();
      runtime.cardTypes.register(namedCardType('Agent conversation tree'));
      const tile = gridOf(cardId).getByRole('button', { name: 'Agent conversation tree' });
      await expect.element(tile).toBeInTheDocument();
      const grid = gridOf(cardId).element();
      expect(tile.element().getBoundingClientRect().width).toBeLessThanOrEqual(grid.clientWidth);
      expect(grid.scrollWidth).toBeLessThanOrEqual(grid.clientWidth);
    } finally {
      root.style.removeProperty('--oa-text-sm');
    }
  });

  test('一种卡片类型都没登记（一个插件都没有）：写着「还没有插件提供卡片」，「去装插件」打开设置的插件页签（需求 0255）', async () => {
    const runtime = await startWorkbench(testWorkbenchOptions());
    // 设置的系统页签要配置服务才登记得上，这里只看按钮打开的是哪个页签
    const openSettings = vi.spyOn(runtime.settings, 'open').mockResolvedValue();
    const { cardId } = await renderBlankCard(runtime);
    await expect.element(cardLocator(cardId).getByText('还没有插件提供卡片')).toBeInTheDocument();
    expect(gridOf(cardId).elements()).toHaveLength(0);
    await userEvent.click(cardLocator(cardId).getByRole('button', { name: '去装插件' }));
    expect(openSettings).toHaveBeenCalledWith(PLUGINS_TAB_ID);
  });

  test('有卡片类型登记或撤销时，开着的宫格跟着变', async () => {
    const { runtime, cardId } = await renderBlankCardWithTestCards();
    await expect.poll(() => tileNames(cardId)).toEqual(TILE_NAMES);
    const unregister = runtime.cardTypes.register(longNameCardType());
    await expect.poll(() => tileNames(cardId)).toContain(LONG_NAME);
    await unregister();
    await expect.poll(() => tileNames(cardId)).toEqual(TILE_NAMES);
  });

  test('按内容区的宽度换行、整体居中；放不下时竖着滚，卡片拉宽后重排', async () => {
    const { runtime, cardId } = await renderBlankCardWithTestCards();
    await expect.poll(() => tileNames(cardId)).toHaveLength(TILE_NAMES.length);
    expect(new Set(tileTops(cardId)).size).toBeGreaterThan(1);
    const scroller = gridOf(cardId).element().parentElement;
    if (scroller === null) {
      throw new Error('宫格外面没有滚动的那一层');
    }
    expect(getComputedStyle(scroller).overflowY).toBe('auto');
    expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);
    await activeCanvasOf(runtime).dispatch('moveCard', {
      cardId,
      rect: { x: 12, y: 12, w: 708, h: 308 },
    });
    await expect.poll(() => new Set(tileTops(cardId)).size).toBe(1);
    const tiles = gridOf(cardId).getByRole('button').elements();
    const grid = gridOf(cardId).element().getBoundingClientRect();
    const first = tiles[0]?.getBoundingClientRect();
    const last = tiles.at(-1)?.getBoundingClientRect();
    if (first === undefined || last === undefined) {
      throw new Error('宫格里没有格子');
    }
    expect(Math.abs(first.left - grid.left - (grid.right - last.right))).toBeLessThan(2);
  });

  test('用 Tab 键一格一格移动焦点，按回车或空格跟点它一样', async () => {
    const { runtime, canvasId, cardId, tabId } = await renderBlankCardWithTestCards();
    const tiles = gridOf(cardId).getByRole('button');
    await expect.poll(() => tiles.elements()).toHaveLength(TILE_NAMES.length);
    tiles.nth(0).element().focus();
    await userEvent.keyboard('{Tab}');
    expect(document.activeElement).toBe(tiles.nth(1).element());
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
    expect(document.activeElement).toBe(tiles.nth(0).element());
    await userEvent.keyboard('{Enter}');
    await expect
      .poll(() => cardStateOf(runtime, cardId).tabs[0])
      .toMatchObject({ id: tabId, kind: 'content', component: testCounter.component.id });
    const second = await runtime.addBlankTab({ canvasId, cardId });
    const noteTile = gridOf(cardId).getByRole('button', { name: '便签' });
    await expect.element(noteTile).toBeInTheDocument();
    noteTile.element().focus();
    await userEvent.keyboard(' ');
    await expect
      .poll(() => cardStateOf(runtime, cardId).tabs[1])
      .toMatchObject({ id: second.tabId, kind: 'content', component: testNote.component.id });
  });

  test('那种卡片指向的组件没登记时，底部提示原因，页签还是空白页签', async () => {
    const { runtime, cardId, tabId } = await renderBlankCard();
    runtime.cardTypes.register(
      defineCardType({
        id: 'openatelier.test/orphan',
        title: '没有组件',
        icon: 'square',
        color: 'teal',
        defaultSize: { w: 6, h: 6 },
        component: 'openatelier.test/nobody',
      }),
    );
    await userEvent.click(gridOf(cardId).getByRole('button', { name: '没有组件' }));
    await expect.element(toast).toMatchTextContent(/^操作没成功：.*openatelier\.test\/nobody/);
    expect(cardStateOf(runtime, cardId).tabs).toEqual([{ id: tabId, kind: 'blank' }]);
  });

  test('空白页签没有模型；关掉它不用确认', async () => {
    const { runtime } = await renderWorkbench();
    const canvasId = activeCanvasIdOf(runtime);
    const note = await placeCard(runtime, { x: 12, y: 12, w: 228, h: 308 });
    const blank = await runtime.addBlankTab({ canvasId, cardId: note });
    expect(runtime.tabContent(blank.tabId)).toBeUndefined();
    await userEvent.click(cardLocator(note).getByRole('button', { name: '关闭页签「新页签」' }));
    await expect.poll(() => cardStateOf(runtime, note).tabs).toHaveLength(1);
    expect(confirmDialog.elements()).toHaveLength(0);
  });
});
