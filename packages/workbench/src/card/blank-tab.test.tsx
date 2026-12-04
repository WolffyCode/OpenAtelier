import '@openatelier/ui/theme.css';
import { createClientRoot, startWorkbench, type WorkbenchRuntime } from '@openatelier/client-core';
import { defineCardType, type CanvasId, type CardId, type TabId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { page, userEvent, type Locator } from 'vitest/browser';
import { COUNTER_LABEL, registerTestCards, testCounter } from '../test-cards.tsx';
import {
  activeCanvasOf,
  addTabOfType,
  cardLocator,
  cardRectOf,
  cardStateOf,
  placeCard,
  renderWorkbench,
  testNote,
} from '../testing.tsx';

const GRID_LABEL = '选一种卡片';
// 登记表按卡片类型 id 排：counter、faulty-create、faulty-tab、faulty-view、note
const TILE_NAMES = ['计数器', '建不起来', '算不出标题', '出错的视图', '便签'];
const LONG_NAME = '一个名字特别特别特别长的卡片类型';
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
  const canvasId = rendered.runtime.canvasList.getState().activeCanvasId;
  const { cardId, tabId } = await rendered.runtime.createBlankCard({
    canvasId,
    at: { col: 0, row: 0 },
    viewCol: 0,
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

function longNameCardType() {
  return defineCardType({
    id: 'openatelier.test/long-name',
    title: LONG_NAME,
    icon: 'square',
    color: 'green',
    defaultSize: { w: 6, h: 6 },
    component: testNote.component.id,
  });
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
    const canvasId = runtime.canvasList.getState().activeCanvasId;
    const note = await placeCard(runtime, { col: 0, row: 0, w: 12, h: 8 });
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

  test('名字一行放不下时末尾显示省略号，鼠标停在这一格上显示完整的名字', async () => {
    const { runtime, cardId } = await renderBlankCard();
    runtime.cardTypes.register(longNameCardType());
    const tile = gridOf(cardId).getByRole('button', { name: LONG_NAME });
    await expect.element(tile).toHaveAttribute('title', LONG_NAME);
    const name = tile.element().lastElementChild;
    if (!(name instanceof HTMLElement)) {
      throw new Error('格子里没有名字');
    }
    expect(getComputedStyle(name).textOverflow).toBe('ellipsis');
    expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
  });

  test('一种卡片类型都没登记时，写着「还没有可用的卡片」', async () => {
    const runtime = await startWorkbench({
      root: createClientRoot(),
      firstCanvas: { name: '画布 1', icon: 'layout-dashboard' },
    });
    const { cardId } = await renderBlankCard(runtime);
    await expect.element(cardLocator(cardId).getByText('还没有可用的卡片')).toBeInTheDocument();
    expect(gridOf(cardId).elements()).toHaveLength(0);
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
    await activeCanvasOf(runtime).dispatch('resizeCard', {
      cardId,
      rect: { col: 0, row: 0, w: 24, h: 8 },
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
    const canvasId = runtime.canvasList.getState().activeCanvasId;
    const note = await placeCard(runtime, { col: 0, row: 0, w: 8, h: 8 });
    const blank = await runtime.addBlankTab({ canvasId, cardId: note });
    expect(runtime.tabContent(blank.tabId)).toBeUndefined();
    await userEvent.click(cardLocator(note).getByRole('button', { name: '关闭页签「新页签」' }));
    await expect.poll(() => cardStateOf(runtime, note).tabs).toHaveLength(1);
    expect(confirmDialog.elements()).toHaveLength(0);
  });
});
