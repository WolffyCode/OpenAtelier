import '@openatelier/ui/theme.css';
import { cardPixelSize, type WorkbenchRuntime, type WorldRect } from '@openatelier/client-core';
import type { CardId, TabId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import cardStyles from '../card/card.module.css';
import canvasStyles from '../canvas/canvas.module.css';
import { centerOf, pressAndDrag, releasePointer } from '../pointer-testing.ts';
import { testCounter, registerTestCards } from '../test-cards.tsx';
import {
  activeCanvasIdOf,
  addTabOfType,
  activeCanvasOf,
  addIdleCanvas,
  cardElement,
  cardLocator,
  cardStateOf,
  clientPointOf,
  placeCard,
  renderWorkbench,
  TEST_GRID,
} from '../testing.tsx';

// 左卡要宽到两个页签都摆得下，页签条不用横着滚（界面字号 16 时）
const LEFT_CARD: WorldRect = { x: 12, y: 12, w: 300, h: 300 };
const RIGHT_CARD: WorldRect = { x: 400, y: 12, w: 240, h: 300 };

interface TwoCards {
  readonly runtime: WorkbenchRuntime;
  readonly left: CardId;
  readonly right: CardId;
}

/** 左边一张卡里两个页签（便签、计数器），右边一张便签卡。 */
async function renderCardWithTwoTabs(): Promise<TwoCards> {
  const { runtime } = await renderWorkbench();
  registerTestCards(runtime);
  const left = await placeCard(runtime, LEFT_CARD);
  const right = await placeCard(runtime, RIGHT_CARD);
  const canvasId = activeCanvasIdOf(runtime);
  await addTabOfType(runtime, { canvasId, cardId: left, cardTypeId: testCounter.cardType.id });
  await expect.poll(() => cardLocator(left).getByRole('tab').elements()).toHaveLength(2);
  return { runtime, left, right };
}

function tabElement(cardId: CardId, index: number): Element {
  const tab = cardLocator(cardId).getByRole('tab').nth(index).element();
  return tab;
}

function headerOf(cardId: CardId): Element {
  const header = cardElement(cardId).querySelector('[data-card-header]');
  if (header === null) {
    throw new Error(`卡 ${cardId} 没有标题栏`);
  }
  return header;
}

function tabIdsOf(runtime: WorkbenchRuntime, cardId: CardId): TabId[] {
  return cardStateOf(runtime, cardId).tabs.map((tab) => tab.id);
}

function ghostLabel(): string | null | undefined {
  return document.querySelector(`.${canvasStyles.ghost}`)?.textContent;
}

function insertionCount(cardId: CardId): number {
  return cardElement(cardId).querySelectorAll(`.${cardStyles.tabInsertion}`).length;
}

describe('在自己的标题栏里拖页签调顺序', () => {
  test('拖动中页签变淡、跟着指针的小标签显示它的标题、落点画一条插入线；松手后顺序变了', async () => {
    const { runtime, left } = await renderCardWithTwoTabs();
    const [noteTabId, counterTabId] = tabIdsOf(runtime, left);
    const counterTab = tabElement(left, 1);
    const noteBox = tabElement(left, 0).getBoundingClientRect();
    const dropPoint = { x: noteBox.left + 2, y: noteBox.top + noteBox.height / 2 };
    pressAndDrag(counterTab, centerOf(counterTab), dropPoint);
    await expect.poll(() => tabElement(left, 1).getAttribute('data-lifted')).toBe('true');
    expect(ghostLabel()).toBe('计数 0');
    expect(insertionCount(left)).toBe(1);
    releasePointer(dropPoint);
    await expect.poll(() => tabIdsOf(runtime, left)).toEqual([counterTabId, noteTabId]);
    expect(ghostLabel()).toBeUndefined();
    expect(insertionCount(left)).toBe(0);
  });

  test('拖到原来的位置松手：顺序不变', async () => {
    const { runtime, left } = await renderCardWithTwoTabs();
    const before = tabIdsOf(runtime, left);
    const noteTab = tabElement(left, 0);
    const from = centerOf(noteTab);
    const dropPoint = { x: from.x + 6, y: from.y };
    pressAndDrag(noteTab, from, dropPoint);
    releasePointer(dropPoint);
    await expect.poll(() => ghostLabel()).toBeUndefined();
    expect(tabIdsOf(runtime, left)).toEqual(before);
  });

  test('拖动中按 Esc 取消：顺序不变，小标签和插入线都消失', async () => {
    const { runtime, left } = await renderCardWithTwoTabs();
    const before = tabIdsOf(runtime, left);
    const counterTab = tabElement(left, 1);
    const noteBox = tabElement(left, 0).getBoundingClientRect();
    pressAndDrag(counterTab, centerOf(counterTab), {
      x: noteBox.left + 2,
      y: noteBox.top + noteBox.height / 2,
    });
    await expect.poll(ghostLabel).toBe('计数 0');
    await userEvent.keyboard('{Escape}');
    await expect.poll(ghostLabel).toBeUndefined();
    expect(insertionCount(left)).toBe(0);
    expect(tabIdsOf(runtime, left)).toEqual(before);
  });
});

describe('把页签拖到别的卡', () => {
  test('拖到别的卡的标题栏停一下：成为那张卡的当前页签，模型还是同一个实例', async () => {
    const { runtime, left, right } = await renderCardWithTwoTabs();
    const counterTabId = tabIdsOf(runtime, left)[1];
    if (counterTabId === undefined) {
      throw new Error('左边那张卡该有两个页签');
    }
    const content = runtime.componentHost.content(counterTabId);
    if (content?.status !== 'ready') {
      throw new Error('计数器的模型该建好了');
    }
    await content.model.dispatch('increment', {});
    const counterTab = tabElement(left, 1);
    const target = centerOf(headerOf(right));
    pressAndDrag(counterTab, centerOf(counterTab), target);
    // 停够 0.12 秒才算要插进去（需求 0188）：目标的标题栏染绿，页签条里有插入线
    await expect.element(cardLocator(right)).toHaveAttribute('data-merge-target', 'true');
    expect(insertionCount(right)).toBe(1);
    releasePointer(target);
    await expect.poll(() => tabIdsOf(runtime, right)).toHaveLength(2);
    expect(tabIdsOf(runtime, left)).toEqual([tabIdsOf(runtime, left)[0]]);
    expect(cardStateOf(runtime, right).activeTabId).toBe(counterTabId);
    expect(runtime.componentHost.content(counterTabId)).toBe(content);
    await expect.element(cardLocator(right).getByTitle('计数 1')).toBeInTheDocument();
  });
});

describe('把页签拖到别处（需求 0186）', () => {
  test('拖到空白处变成一张新卡：大小按这种卡片类型想要的来，指针落在新卡标题栏左边一点，虚线框就是落点', async () => {
    const { runtime, left } = await renderCardWithTwoTabs();
    const counterTabId = tabIdsOf(runtime, left)[1];
    const counterTab = tabElement(left, 1);
    const dropPoint = clientPointOf({ x: 700, y: 400 });
    pressAndDrag(counterTab, centerOf(counterTab), dropPoint);
    await expect.poll(() => document.querySelectorAll('[data-drop-preview]').length).toBe(1);
    releasePointer(dropPoint);
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(3);
    const created = activeCanvasOf(runtime)
      .getState()
      .cards.find((card) => card.tabs[0]?.id === counterTabId);
    const size = cardPixelSize(testCounter.cardType.defaultSize, {
      w: TEST_GRID.colPx,
      h: TEST_GRID.rowPx,
    });
    expect(created?.rect).toEqual({ x: 700 - 24, y: 400 - 16, ...size });
    expect(cardStateOf(runtime, left).tabs).toHaveLength(1);
  });

  test('拖到别的卡的卡身上（不是标题栏）也是变成新卡，叠在上面', async () => {
    const { runtime, left, right } = await renderCardWithTwoTabs();
    const counterTab = tabElement(left, 1);
    const body = cardElement(right).querySelector('[data-card-body]');
    if (body === null) {
      throw new Error('右边那张卡没有内容区');
    }
    const dropPoint = centerOf(body);
    pressAndDrag(counterTab, centerOf(counterTab), dropPoint);
    releasePointer(dropPoint);
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(3);
    expect(cardStateOf(runtime, right).tabs).toHaveLength(1);
  });
});

describe('拖到浮岛上（需求 0196）', () => {
  test('把页签拖到浮岛的画布按钮上松手：浮岛压在画布上，照常在那里变成这张画布上的新卡，不会跑到别的画布、也不切画布', async () => {
    const { runtime, left } = await renderCardWithTwoTabs();
    const idleCanvasId = await addIdleCanvas(runtime, { name: '设计', icon: 'palette' });
    const cardCount = activeCanvasOf(runtime).getState().cards.length;
    const counterTab = tabElement(left, 1);
    const target = centerOf(page.getByRole('button', { name: '画布列表' }).element());
    pressAndDrag(counterTab, centerOf(counterTab), target);
    releasePointer(target);
    await expect.poll(ghostLabel).toBeUndefined();
    await expect.poll(() => tabIdsOf(runtime, left)).toHaveLength(1);
    expect(activeCanvasOf(runtime).getState().cards).toHaveLength(cardCount + 1);
    expect(runtime.canvas(idleCanvasId)?.getState().cards ?? []).toHaveLength(0);
    expect(activeCanvasIdOf(runtime)).not.toBe(idleCanvasId);
  });
});
