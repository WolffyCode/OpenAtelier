import '@openatelier/ui/theme.css';
import type { GridRect, WorkbenchRuntime } from '@openatelier/client-core';
import type { CardId, TabId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import cardStyles from '../card/card.module.css';
import canvasStyles from '../canvas/canvas.module.css';
import { centerOf, movePointer, pressAndDrag, releasePointer } from '../pointer-testing.ts';
import { testCounter, registerTestCards } from '../test-cards.tsx';
import {
  activeCanvasIdOf,
  addTabOfType,
  activeCanvasOf,
  addIdleCanvas,
  cardElement,
  cardLocator,
  cardRectOf,
  cardStateOf,
  cellCenter,
  placeCard,
  renderWorkbench,
} from '../testing.tsx';

const LEFT_CARD: GridRect = { col: 0, row: 0, w: 8, h: 8 };
const RIGHT_CARD: GridRect = { col: 10, row: 0, w: 8, h: 8 };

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

/** 等合并的高亮亮满：先停 0.15 秒算进合并区，再停 0.35 秒。 */
async function expectMergeReady(cardId: CardId): Promise<void> {
  await expect
    .poll(() =>
      cardElement(cardId).querySelector('[data-merge-target]')?.getAttribute('data-merge-target'),
    )
    .toBe('ready');
}

describe('在自己的标题栏里拖页签调顺序', () => {
  test('拖动中页签变淡、跟着指针的小标签显示它的标题、落点画一条插入线；松手后顺序变了', async () => {
    const { runtime, left } = await renderCardWithTwoTabs();
    const [noteTabId, counterTabId] = tabIdsOf(runtime, left);
    const counterTab = tabElement(left, 1);
    const noteBox = tabElement(left, 0).getBoundingClientRect();
    // 卡窄，页签条横着滚到了当前页签（计数器）那头，便签页签左边一截在看不见的地方：落在它看得见的那一截上
    const stripLeft = cardLocator(left).getByRole('tablist').element().getBoundingClientRect().left;
    const dropPoint = {
      x: Math.max(noteBox.left, stripLeft) + 2,
      y: noteBox.top + noteBox.height / 2,
    };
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
  test('拖到别的卡的标题栏：成为那张卡的当前页签，模型还是同一个实例', async () => {
    const { runtime, left, right } = await renderCardWithTwoTabs();
    const counterTabId = tabIdsOf(runtime, left)[1];
    if (counterTabId === undefined) {
      throw new Error('左边那张卡该有两个页签');
    }
    const content = runtime.tabContent(counterTabId);
    if (content?.status !== 'ready') {
      throw new Error('计数器的模型该建好了');
    }
    await content.model.dispatch('increment', {});
    const counterTab = tabElement(left, 1);
    const target = centerOf(headerOf(right));
    pressAndDrag(counterTab, centerOf(counterTab), target);
    await expectMergeReady(right);
    releasePointer(target);
    await expect.poll(() => tabIdsOf(runtime, right)).toHaveLength(2);
    expect(tabIdsOf(runtime, left)).toEqual([tabIdsOf(runtime, left)[0]]);
    expect(cardStateOf(runtime, right).activeTabId).toBe(counterTabId);
    expect(runtime.tabContent(counterTabId)).toBe(content);
    await expect.element(cardLocator(right).getByTitle('计数 1')).toBeInTheDocument();
  });

  test('卡里最后一个页签被拖走，这张卡消失，剩下的那张留在原地', async () => {
    const { runtime, left, right } = await renderWorkbenchWithTwoNotes();
    const soleTab = cardLocator(left).getByTitle('便签').element();
    const target = centerOf(headerOf(right));
    pressAndDrag(soleTab, centerOf(soleTab), target);
    await expectMergeReady(right);
    releasePointer(target);
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
    expect(cardStateOf(runtime, right).tabs).toHaveLength(2);
    expect(cardStateOf(runtime, right)).toMatchObject({ status: 'normal', rect: RIGHT_CARD });
  });
});

describe('把页签拖到画布空白处', () => {
  test('落点附近放得下时变成一张新卡，大小按这种卡片类型想要的来', async () => {
    const { runtime, left } = await renderCardWithTwoTabs();
    const counterTabId = tabIdsOf(runtime, left)[1];
    const counterTab = tabElement(left, 1);
    const dropPoint = cellCenter(22, 4);
    pressAndDrag(counterTab, centerOf(counterTab), dropPoint);
    await expect.poll(() => document.querySelectorAll('[data-drop-preview]').length).toBe(1);
    releasePointer(dropPoint);
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(3);
    const created = activeCanvasOf(runtime)
      .getState()
      .cards.find((card) => card.tabs[0]?.id === counterTabId);
    if (created?.status !== 'normal') {
      throw new Error('拖出来的页签该变成一张普通卡');
    }
    expect(created.rect).toMatchObject({ w: 6, h: 4 });
    expect(created.rect.col).toBeGreaterThanOrEqual(20);
    expect(cardStateOf(runtime, left).tabs).toHaveLength(1);
  });

  test('往左拖进一张卡的远端：变成一张新卡插在它前面，它往右让', async () => {
    const { runtime } = await renderWorkbench();
    registerTestCards(runtime);
    const left = await placeCard(runtime, { col: 0, row: 0, w: 10, h: 16 });
    const source = await placeCard(runtime, { col: 12, row: 0, w: 18, h: 16 });
    const canvasId = activeCanvasIdOf(runtime);
    await addTabOfType(runtime, { canvasId, cardId: source, cardTypeId: testCounter.cardType.id });
    await expect.poll(() => cardLocator(source).getByRole('tab').elements()).toHaveLength(2);
    const counterTabId = tabIdsOf(runtime, source)[1];
    const counterTab = tabElement(source, 1);
    // 页签从右边那张卡往左拖，进左边那张卡：从右边进来，走到它远端（离右边超过 2/3 卡宽）
    const leftBox = cardElement(left).getBoundingClientRect();
    const y = leftBox.top + leftBox.height / 2;
    pressAndDrag(counterTab, centerOf(counterTab), { x: leftBox.right - 10, y });
    const dropPoint = { x: leftBox.left + 10, y };
    movePointer(dropPoint);
    await expect.poll(() => document.querySelectorAll('[data-drop-preview]').length).toBe(1);
    releasePointer(dropPoint);
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(3);
    const created = activeCanvasOf(runtime)
      .getState()
      .cards.find((card) => card.tabs[0]?.id === counterTabId);
    expect(created).toMatchObject({ status: 'normal', rect: { col: 0, row: 0, w: 6, h: 4 } });
    expect(cardRectOf(runtime, left).col).toBe(6);
    expect(cardStateOf(runtime, source).tabs).toHaveLength(1);
  });
});

describe('拖到图标栏上', () => {
  test('把页签拖到图标栏上松手：页签留在原来那张卡里，别的画布不受影响', async () => {
    const { runtime, left } = await renderCardWithTwoTabs();
    const idleCanvasId = await addIdleCanvas(runtime, { name: '设计', icon: 'palette' });
    const before = tabIdsOf(runtime, left);
    const counterTab = tabElement(left, 1);
    const target = centerOf(page.getByRole('button', { name: '设计' }).element());
    pressAndDrag(counterTab, centerOf(counterTab), target);
    releasePointer(target);
    await expect.poll(ghostLabel).toBeUndefined();
    expect(tabIdsOf(runtime, left)).toEqual(before);
    expect(runtime.canvas(idleCanvasId)?.getState().cards ?? []).toHaveLength(0);
    expect(activeCanvasIdOf(runtime)).not.toBe(idleCanvasId);
  });
});

/** 两张各只有一个便签页签的卡。 */
async function renderWorkbenchWithTwoNotes(): Promise<TwoCards> {
  const { runtime } = await renderWorkbench();
  const left = await placeCard(runtime, LEFT_CARD);
  const right = await placeCard(runtime, RIGHT_CARD);
  return { runtime, left, right };
}
