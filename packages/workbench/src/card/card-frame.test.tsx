import '@openatelier/ui/theme.css';
import type { GridRect, WorkbenchRuntime } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  COUNTER_LABEL,
  COUNTER_NOTE_LABEL,
  registerTestCards,
  testCounter,
} from '../test-cards.tsx';
import {
  activeCanvasIdOf,
  activeCanvasOf,
  canvasViewport,
  cardElement,
  cardLocator,
  cardStateOf,
  addTabOfType,
  placeCard,
  renderWorkbench,
  setCardStatus,
  TEST_GRID,
} from '../testing.tsx';
import styles from './card.module.css';

// 这两张卡宽得能把标题栏的按钮全摆出来；窄卡把按钮收进「⋯」另有一组用例
const LEFT_CARD: GridRect = { col: 0, row: 0, w: 12, h: 8 };
const RIGHT_CARD: GridRect = { col: 14, row: 0, w: 12, h: 6 };
// 168 像素：除了「联动」「关闭」，别的按钮都收进「⋯」
const NARROW_CARD: GridRect = { col: 0, row: 0, w: 6, h: 6 };
// 228 像素：还能摆出一个「放大」
const MEDIUM_CARD: GridRect = { col: 8, row: 0, w: 8, h: 6 };
const confirmDialog = page.getByRole('alertdialog');
// 三个页签放得下全部名字、按钮却放不全的宽度（420 像素）
const WIDE_TABS_CARD: GridRect = { col: 0, row: 0, w: 14, h: 6 };
const HEADER_PADDING_PX = 6;
const STRIP_SHARE = 0.6;

/** 页签条里的页签都不挤时有多宽：临时让它和页签都不缩，量完放回去。 */
function naturalStripWidth(strip: Element): number {
  if (!(strip instanceof HTMLElement)) {
    throw new Error('页签条应该是一个 HTML 元素');
  }
  const tabs = [...strip.children].filter(
    (child): child is HTMLElement => child instanceof HTMLElement,
  );
  const before = { flex: strip.style.flex, maxWidth: strip.style.maxWidth };
  strip.style.flex = 'none';
  strip.style.maxWidth = 'none';
  tabs.forEach((tab) => tab.style.setProperty('flex-shrink', '0'));
  const width = strip.scrollWidth;
  strip.style.flex = before.flex;
  strip.style.maxWidth = before.maxWidth;
  tabs.forEach((tab) => tab.style.removeProperty('flex-shrink'));
  return width;
}

function headerOf(cardId: CardId): Element {
  const header = cardElement(cardId).querySelector('[data-card-header]');
  if (header === null) {
    throw new Error(`卡 ${cardId} 没有标题栏`);
  }
  return header;
}

function addTab(runtime: WorkbenchRuntime, cardId: CardId, cardTypeId: string) {
  const canvasId = activeCanvasIdOf(runtime);
  return addTabOfType(runtime, { canvasId, cardId, cardTypeId });
}

function menuItemTexts(): (string | null)[] {
  return page
    .getByRole('menuitem')
    .elements()
    .map((item) => item.textContent);
}

/** 标题栏右边那排按钮的名字，从左到右；页签条里页签上的关闭按钮不算。 */
function headerButtonNames(cardId: CardId): (string | null)[] {
  return [...headerOf(cardId).querySelectorAll('button')]
    .filter((button) => button.closest('[role="tablist"]') === null)
    .map((button) => button.getAttribute('aria-label'));
}

/** 卡里第几个页签整个落在页签条看得见的那一段里。 */
function isTabInView(cardId: CardId, index: number): boolean {
  const strip = cardLocator(cardId).getByRole('tablist').element().getBoundingClientRect();
  const tab = cardLocator(cardId).getByRole('tab').nth(index).element().getBoundingClientRect();
  return tab.left >= strip.left && tab.right <= strip.right;
}

async function renderOneCard(rect: GridRect): Promise<{
  runtime: WorkbenchRuntime;
  cardId: CardId;
}> {
  const { runtime } = await renderWorkbench();
  registerTestCards(runtime);
  const cardId = await placeCard(runtime, rect);
  return { runtime, cardId };
}

/** 一张窄卡，里面四个页签（便签加三个计数器），当前是最后一个。 */
async function renderNarrowCardWithFourTabs(): Promise<{
  runtime: WorkbenchRuntime;
  cardId: CardId;
}> {
  const { runtime, cardId } = await renderOneCard(NARROW_CARD);
  await addTab(runtime, cardId, testCounter.cardType.id);
  await addTab(runtime, cardId, testCounter.cardType.id);
  await addTab(runtime, cardId, testCounter.cardType.id);
  await expect.poll(() => cardLocator(cardId).getByRole('tab').elements()).toHaveLength(4);
  return { runtime, cardId };
}

/** 鼠标滚轮竖着滚一下。 */
function verticalWheel(deltaY: number): WheelEvent {
  return new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true });
}

/** 两张卡：左边一张便签，右边一张计数器。 */
async function renderTwoCards(): Promise<{
  runtime: WorkbenchRuntime;
  note: CardId;
  counter: CardId;
}> {
  const { runtime } = await renderWorkbench();
  registerTestCards(runtime);
  const note = await placeCard(runtime, LEFT_CARD);
  const counter = await placeCard(runtime, RIGHT_CARD, testCounter.cardType.id);
  await expect.element(cardLocator(counter).getByLabelText(COUNTER_LABEL)).toBeInTheDocument();
  return { runtime, note, counter };
}

describe('新增页签', () => {
  test('点标题栏的「+」：不弹菜单，直接在这张卡最后加一个空白页签并切过去', async () => {
    const { runtime, note } = await renderTwoCards();
    await userEvent.click(cardLocator(note).getByRole('button', { name: '新增页签' }));
    await expect.element(cardLocator(note).getByRole('tablist')).toBeInTheDocument();
    expect(page.getByRole('menu').elements()).toHaveLength(0);
    const card = cardStateOf(runtime, note);
    expect(card.tabs.map((tab) => tab.kind)).toEqual(['content', 'blank']);
    expect(card.activeTabId).toBe(card.tabs[1]?.id);
    const blankTab = cardLocator(note).getByRole('tab').nth(1);
    await expect.element(blankTab).toHaveAttribute('aria-selected', 'true');
    await expect.element(blankTab).toHaveAttribute('title', '新页签');
    await expect
      .element(cardLocator(note).getByRole('group', { name: '选一种卡片' }))
      .toBeInTheDocument();
  });
});

describe('页签条', () => {
  test('卡里只有一个页签时不画页签条，只显示图标和标题', async () => {
    const { note } = await renderTwoCards();
    expect(cardLocator(note).getByRole('tablist').elements()).toHaveLength(0);
    await expect.element(cardLocator(note).getByTitle('便签')).toBeInTheDocument();
  });

  test('点页签切换当前页签；点页签上的关闭按钮关掉那个页签', async () => {
    const { runtime, note } = await renderTwoCards();
    await addTab(runtime, note, testCounter.cardType.id);
    const tabs = cardLocator(note).getByRole('tab');
    await expect.poll(() => tabs.elements()).toHaveLength(2);
    await userEvent.click(tabs.nth(0));
    const [noteTab, counterTab] = cardStateOf(runtime, note).tabs;
    if (noteTab === undefined || counterTab === undefined) {
      throw new Error('卡里应该有便签和计数器两个页签');
    }
    await expect.poll(() => cardStateOf(runtime, note).activeTabId).toBe(noteTab.id);
    await expect.element(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(cardLocator(note).getByRole('button', { name: '关闭页签「计数 0」' }));
    await expect
      .poll(() => cardStateOf(runtime, note).tabs.map((tab) => tab.id))
      .toEqual([noteTab.id]);
    expect(runtime.tabContent(counterTab.id)).toBeUndefined();
  });

  test('有未保存的改动时页签上有标记；关这个页签先确认，取消就不关，确认才关', async () => {
    const { runtime, note } = await renderTwoCards();
    await addTab(runtime, note, testCounter.cardType.id);
    await userEvent.click(cardLocator(note).getByRole('tab').nth(0));
    await userEvent.fill(cardLocator(note).getByRole('textbox'), '草稿');
    const dirtyTab = cardLocator(note).getByRole('tab').nth(0);
    await expect.element(dirtyTab).toHaveAttribute('title', '草稿');
    expect(dirtyTab.element().querySelectorAll(`.${styles.dirtyDot}`)).toHaveLength(1);
    await userEvent.click(cardLocator(note).getByRole('button', { name: '关闭页签「草稿」' }));
    await expect.element(confirmDialog).toMatchTextContent(/草稿/);
    await userEvent.click(confirmDialog.getByRole('button', { name: '取消' }));
    expect(cardStateOf(runtime, note).tabs).toHaveLength(2);
    await userEvent.click(cardLocator(note).getByRole('button', { name: '关闭页签「草稿」' }));
    await userEvent.click(confirmDialog.getByRole('button', { name: '关闭' }));
    await expect.poll(() => cardStateOf(runtime, note).tabs).toHaveLength(1);
  });
});

describe('关闭卡片', () => {
  test('没有未保存的改动时直接关掉，剩下的那张留在原地（不再铺满这一屏）', async () => {
    const { runtime, note, counter } = await renderTwoCards();
    await userEvent.click(cardLocator(counter).getByRole('button', { name: '关闭这张卡' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
    expect(cardStateOf(runtime, note)).toMatchObject({ status: 'normal', rect: LEFT_CARD });
    expect(confirmDialog.elements()).toHaveLength(0);
  });

  test('卡里有页签有未保存的改动时先确认，确认框里列出这些页签', async () => {
    const { runtime, note } = await renderTwoCards();
    await userEvent.fill(cardLocator(note).getByRole('textbox'), '会议记录');
    await userEvent.click(cardLocator(note).getByRole('button', { name: '关闭这张卡' }));
    await expect
      .element(confirmDialog)
      .toMatchTextContent('这些页签里的改动还没保存，关掉就没了：会议记录');
    await userEvent.click(confirmDialog.getByRole('button', { name: '关闭' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
  });
});

describe('放大', () => {
  test('点放大按钮：卡临时铺满画布区、跟画布区并成一个框，别的卡藏起来，不能拖也不能缩放；再点还原', async () => {
    const { runtime, note, counter } = await renderTwoCards();
    await userEvent.click(cardLocator(note).getByRole('button', { name: '放大' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().maximizedCardId).toBe(note);
    const noteElement = cardElement(note);
    expect(noteElement.getAttribute('data-maximized')).toBe('true');
    expect(cardElement(counter).getAttribute('data-hidden')).toBe('true');
    expect(noteElement.querySelectorAll('[data-edge]')).toHaveLength(0);
    expect(noteElement.getAttribute('data-movable')).toBe('false');
    await expect.element(cardLocator(note).getByText('临时放大 · Esc 还原')).toBeVisible();
    const areaBox = canvasViewport().getBoundingClientRect();
    await expect.poll(() => noteElement.getBoundingClientRect().width).toBe(areaBox.width);
    expect(noteElement.getBoundingClientRect().height).toBe(areaBox.height);
    expect(noteElement.getBoundingClientRect().left).toBe(areaBox.left);
    // 圆角跟画布区一样，只剩一层框
    const inner = noteElement.querySelector(`.${styles.inner}`);
    const area = page.getByRole('region', { name: '画布' }).element();
    const areaRadius = getComputedStyle(area).borderTopLeftRadius;
    expect(inner === null ? '' : getComputedStyle(inner).borderTopLeftRadius).toBe(areaRadius);
    expect(cardStateOf(runtime, note)).toMatchObject({ status: 'normal', rect: LEFT_CARD });
    await userEvent.click(cardLocator(note).getByRole('button', { name: '还原' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().maximizedCardId).toBeNull();
    expect(cardElement(counter).getAttribute('data-hidden')).toBe('false');
  });

  test('双击标题栏放大，按 Esc 还原；双击标题栏上的按钮不算', async () => {
    const { runtime, counter } = await renderTwoCards();
    // 双击一个不动布局的按钮：放大按钮自己会切放大，两下点击之间标题栏一变，第二下就落到别的按钮上了
    await userEvent.dblClick(
      cardLocator(counter).getByRole('button', { name: '联动', exact: true }),
    );
    await expect.poll(() => cardElement(counter).getAttribute('data-maximized')).toBe('false');
    expect(activeCanvasOf(runtime).getState().maximizedCardId).toBeNull();
    const title = cardLocator(counter).getByTitle('计数 0');
    await userEvent.dblClick(title);
    await expect.poll(() => activeCanvasOf(runtime).getState().maximizedCardId).toBe(counter);
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => activeCanvasOf(runtime).getState().maximizedCardId).toBeNull();
  });
});

describe('放大时的 Esc', () => {
  test('菜单开着时按 Esc 只关菜单，放大的卡还放着', async () => {
    const { runtime, counter } = await renderTwoCards();
    await userEvent.click(cardLocator(counter).getByRole('button', { name: '放大' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().maximizedCardId).toBe(counter);
    await userEvent.click(headerOf(counter), { button: 'right' });
    await expect.element(page.getByRole('menu')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => page.getByRole('menu').elements()).toHaveLength(0);
    expect(activeCanvasOf(runtime).getState().maximizedCardId).toBe(counter);
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => activeCanvasOf(runtime).getState().maximizedCardId).toBeNull();
  });

  test('卡里面已经处理过的 Esc（preventDefault 过）不还原放大的卡（需求 0025）', async () => {
    const { runtime, counter } = await renderTwoCards();
    const input = cardLocator(counter).getByLabelText(COUNTER_NOTE_LABEL);
    // 当作卡里的搜索框：Esc 是退出搜索，它自己处理掉
    input.element().addEventListener('keydown', (event) => {
      if (event instanceof KeyboardEvent && event.key === 'Escape') {
        event.preventDefault();
      }
    });
    await userEvent.click(cardLocator(counter).getByRole('button', { name: '放大' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().maximizedCardId).toBe(counter);
    await userEvent.click(input);
    await userEvent.keyboard('{Escape}');
    // 等一拍：要是外壳还原了，这时候已经还原了
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(activeCanvasOf(runtime).getState().maximizedCardId).toBe(counter);
    await userEvent.click(cardLocator(counter).getByLabelText(COUNTER_LABEL));
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => activeCanvasOf(runtime).getState().maximizedCardId).toBeNull();
  });
});

describe('固定和悬浮', () => {
  test('点「固定」：卡定在屏幕上此刻的位置，画在固定层里；再点一下变回普通卡', async () => {
    const { runtime, note } = await renderTwoCards();
    const before = cardElement(note).getBoundingClientRect();
    await userEvent.click(cardLocator(note).getByRole('button', { name: '固定' }));
    await expect.poll(() => cardStateOf(runtime, note).status).toBe('pinned');
    expect(cardStateOf(runtime, note)).toMatchObject({ rect: LEFT_CARD });
    await expect
      .element(cardLocator(note).getByRole('button', { name: '取消固定' }))
      .toHaveAttribute('aria-pressed', 'true');
    const pinnedArea = page.getByLabelText('固定的卡片');
    expect(pinnedArea.element().contains(cardElement(note))).toBe(true);
    expect(cardElement(note).getBoundingClientRect().left).toBe(before.left);
    expect(cardElement(note).getAttribute('data-movable')).toBe('true');
    await userEvent.click(cardLocator(note).getByRole('button', { name: '取消固定' }));
    await expect.poll(() => cardStateOf(runtime, note).status).toBe('normal');
    expect(canvasViewport().contains(cardElement(note))).toBe(true);
    expect(cardElement(note).getBoundingClientRect().left).toBe(before.left);
  });

  test('滚动之后再固定：卡定在屏幕上原地；取消固定回到画布上原来那一列', async () => {
    const { runtime, counter } = await renderTwoCards();
    canvasViewport().scrollLeft = 2 * TEST_GRID.colPx;
    await expect.poll(() => activeCanvasOf(runtime).getState().scrollCol).toBe(2);
    const before = cardElement(counter).getBoundingClientRect();
    await userEvent.click(cardLocator(counter).getByRole('button', { name: '固定' }));
    // 画布坐标第 14 列、看到的是第 2 列，所以它此刻在屏幕上是第 12 列
    await expect
      .poll(() => cardStateOf(runtime, counter))
      .toMatchObject({ status: 'pinned', rect: { col: 12, row: 0 } });
    expect(cardElement(counter).getBoundingClientRect().left).toBe(before.left);
    await userEvent.click(cardLocator(counter).getByRole('button', { name: '取消固定' }));
    await expect
      .poll(() => cardStateOf(runtime, counter))
      .toMatchObject({ status: 'normal', rect: RIGHT_CARD });
    expect(cardElement(counter).getBoundingClientRect().left).toBe(before.left);
  });

  test('点「悬浮」：卡脱离网格、画在悬浮层里，位置是它此刻占的比例；再点一下吸回格子', async () => {
    const { runtime, note } = await renderTwoCards();
    const before = cardElement(note).getBoundingClientRect();
    await userEvent.click(cardLocator(note).getByRole('button', { name: '悬浮' }));
    await expect.poll(() => cardStateOf(runtime, note).status).toBe('floating');
    const floatArea = page.getByLabelText('悬浮的卡片');
    expect(floatArea.element().contains(cardElement(note))).toBe(true);
    const floated = cardElement(note).getBoundingClientRect();
    expect(Math.round(floated.left)).toBe(Math.round(before.left));
    expect(Math.round(floated.width)).toBe(Math.round(before.width));
    await expect
      .element(cardLocator(note).getByRole('button', { name: '取消悬浮' }))
      .toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(cardLocator(note).getByRole('button', { name: '取消悬浮' }));
    await expect.poll(() => cardStateOf(runtime, note).status).toBe('normal');
    expect(cardStateOf(runtime, note)).toMatchObject({ rect: { col: 0, row: 0 } });
  });

  test('按另一个开关直接换过去：固定的卡点「悬浮」就变成悬浮，不用先取消固定', async () => {
    const { runtime, note } = await renderTwoCards();
    await setCardStatus(runtime, note, { status: 'pinned' });
    await expect.poll(() => cardStateOf(runtime, note).status).toBe('pinned');
    await userEvent.click(cardLocator(note).getByRole('button', { name: '悬浮' }));
    await expect.poll(() => cardStateOf(runtime, note).status).toBe('floating');
    await expect
      .element(cardLocator(note).getByRole('button', { name: '固定' }))
      .toHaveAttribute('aria-pressed', 'false');
  });

  test('固定的卡和悬浮的卡都能关、都能加页签', async () => {
    const { runtime, note, counter } = await renderTwoCards();
    await setCardStatus(runtime, note, { status: 'pinned' });
    await setCardStatus(runtime, counter, {
      status: 'floating',
      box: { left: 0.5, top: 0, width: 0.4, height: 0.4 },
    });
    await expect.poll(() => cardStateOf(runtime, counter).status).toBe('floating');
    await userEvent.click(cardLocator(note).getByRole('button', { name: '新增页签' }));
    await expect.poll(() => cardStateOf(runtime, note).tabs).toHaveLength(2);
    await userEvent.click(cardLocator(counter).getByRole('button', { name: '关闭这张卡' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
  });
});

describe('窄卡的标题栏', () => {
  test('宽到都放得下时按钮全摆出来，没有「⋯」', async () => {
    const { note } = await renderTwoCards();
    expect(headerButtonNames(note)).toEqual([
      '联动',
      '新增页签',
      '固定',
      '悬浮',
      '放大',
      '关闭这张卡',
    ]);
  });

  test('窄到放不下时只留「联动」和「关闭」，别的收进「⋯」，菜单里按标题栏上的顺序列', async () => {
    const { cardId } = await renderOneCard(NARROW_CARD);
    expect(headerButtonNames(cardId)).toEqual(['联动', '更多', '关闭这张卡']);
    await userEvent.click(cardLocator(cardId).getByRole('button', { name: '更多' }));
    await expect.element(page.getByRole('menu', { name: '更多' })).toBeInTheDocument();
    expect(menuItemTexts()).toEqual(['新增页签', '固定', '悬浮', '放大']);
  });

  test('「⋯」点一下开、再点一下关（需求 0075）', async () => {
    const { cardId } = await renderOneCard(NARROW_CARD);
    const more = cardLocator(cardId).getByRole('button', { name: '更多' });
    await userEvent.click(more);
    await expect.element(page.getByRole('menu', { name: '更多' })).toBeInTheDocument();
    await userEvent.click(more);
    await expect.element(page.getByRole('menu', { name: '更多' })).not.toBeInTheDocument();
  });

  test('收进「⋯」的按钮从菜单里点照样管用：固定之后菜单里变成「取消固定」', async () => {
    const { runtime, cardId } = await renderOneCard(NARROW_CARD);
    await userEvent.click(cardLocator(cardId).getByRole('button', { name: '更多' }));
    await userEvent.click(page.getByRole('menuitem', { name: '固定' }));
    await expect.poll(() => cardStateOf(runtime, cardId).status).toBe('pinned');
    await userEvent.click(cardLocator(cardId).getByRole('button', { name: '更多' }));
    expect(menuItemTexts()).toEqual(['新增页签', '取消固定', '悬浮', '放大']);
  });

  test('放得下一个时先摆出最常用的「放大」', async () => {
    const { cardId } = await renderOneCard(MEDIUM_CARD);
    expect(headerButtonNames(cardId)).toEqual(['联动', '放大', '更多', '关闭这张卡']);
  });

  test('几个页签时页签条先拿到它要的宽度、最多标题栏的 60%，当前页签不缩，按钮只用剩下的地方（需求 0080）', async () => {
    const { runtime, cardId } = await renderOneCard(WIDE_TABS_CARD);
    await addTab(runtime, cardId, testCounter.cardType.id);
    await addTab(runtime, cardId, testCounter.cardType.id);
    await expect.poll(() => cardLocator(cardId).getByRole('tab').elements()).toHaveLength(3);
    const header = headerOf(cardId).getBoundingClientRect();
    const strip = cardLocator(cardId).getByRole('tablist').element();
    const natural = naturalStripWidth(strip);
    const contentWidth = header.width - HEADER_PADDING_PX * 2;
    const wanted = Math.min(natural, contentWidth * STRIP_SHARE);
    await expect.poll(() => strip.getBoundingClientRect().width).toBeGreaterThanOrEqual(wanted - 1);
    expect(strip.getBoundingClientRect().width).toBeLessThanOrEqual(contentWidth * STRIP_SHARE + 1);
    const activeTitle = cardLocator(cardId)
      .getByRole('tab', { selected: true })
      .element()
      .querySelector('[class*="_tabTitle_"]');
    expect(activeTitle?.scrollWidth).toBeLessThanOrEqual(activeTitle?.clientWidth ?? 0);
    // 页签条变宽以后，按钮下一帧才按新的宽度重新摆
    const buttonsFit = (): boolean => {
      const buttons = [...headerOf(cardId).querySelectorAll('button')].filter(
        (button) => button.closest('[role="tablist"]') === null,
      );
      const firstLeft = buttons[0]?.getBoundingClientRect().left ?? 0;
      const lastRight = buttons.at(-1)?.getBoundingClientRect().right ?? Infinity;
      return firstLeft >= strip.getBoundingClientRect().right && lastRight <= header.right;
    };
    await expect.poll(buttonsFit).toBe(true);
    expect(headerButtonNames(cardId)).toContain('更多');
  });

  test('页签多到放不下时页签条横着滚，当前页签总在看得见的地方', async () => {
    const { runtime, cardId } = await renderNarrowCardWithFourTabs();
    const strip = cardLocator(cardId).getByRole('tablist').element();
    expect(strip.scrollWidth).toBeGreaterThan(strip.clientWidth);
    await expect.poll(() => isTabInView(cardId, 3)).toBe(true);
    expect(isTabInView(cardId, 0)).toBe(false);
    const firstTabId = cardStateOf(runtime, cardId).tabs[0]?.id;
    if (firstTabId === undefined) {
      throw new Error('卡里应该有页签');
    }
    await activeCanvasOf(runtime).dispatch('activateTab', { tabId: firstTabId });
    await expect.poll(() => isTabInView(cardId, 0)).toBe(true);
  });

  test('鼠标滚轮停在放不下的页签条上只横着滚页签条，滚到头了停住，画布不动', async () => {
    const { cardId } = await renderNarrowCardWithFourTabs();
    await expect.poll(() => isTabInView(cardId, 3)).toBe(true);
    const strip = cardLocator(cardId).getByRole('tablist').element();
    strip.dispatchEvent(verticalWheel(-strip.scrollWidth));
    expect(strip.scrollLeft).toBe(0);
    expect(isTabInView(cardId, 0)).toBe(true);
    expect(canvasViewport().scrollLeft).toBe(0);
    strip.dispatchEvent(verticalWheel(strip.scrollWidth));
    expect(isTabInView(cardId, 3)).toBe(true);
    expect(canvasViewport().scrollLeft).toBe(0);
    const pastTheEnd = verticalWheel(TEST_GRID.colPx);
    strip.dispatchEvent(pastTheEnd);
    expect(pastTheEnd.defaultPrevented).toBe(true);
    expect(canvasViewport().scrollLeft).toBe(0);
    // 按着 Shift 归画布（需求 0082）
    const stripBefore = strip.scrollLeft;
    strip.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: TEST_GRID.colPx,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await expect.poll(() => canvasViewport().scrollLeft).toBe(TEST_GRID.colPx);
    expect(strip.scrollLeft).toBe(stripBefore);
  });
});

describe('焦点和快捷键', () => {
  test('在卡上按下就成了焦点卡，视图知道自己有焦点；按 + - 调计数器的命令', async () => {
    const { note, counter } = await renderTwoCards();
    const output = cardLocator(counter).getByLabelText(COUNTER_LABEL);
    await userEvent.click(output);
    expect(cardElement(counter).getAttribute('data-focused')).toBe('true');
    expect(cardElement(note).getAttribute('data-focused')).toBe('false');
    await expect.element(output).toHaveAttribute('data-focused', 'true');
    await expect.element(output).toHaveAttribute('data-cols', String(RIGHT_CARD.w));
    await userEvent.keyboard('++-+');
    await expect.element(output).toHaveTextContent('2');
  });

  test('按着 Ctrl 之类的修饰键、按的键没有对应的快捷键时不调命令', async () => {
    const { counter } = await renderTwoCards();
    const output = cardLocator(counter).getByLabelText(COUNTER_LABEL);
    await userEvent.click(output);
    await userEvent.keyboard('{Control>}+{/Control}x');
    expect(output.element().textContent).toBe('0');
  });

  test('卡片的组合键在卡里的输入框里也生效，单键在输入框里照旧是打字（需求 0025）', async () => {
    const { counter } = await renderTwoCards();
    const output = cardLocator(counter).getByLabelText(COUNTER_LABEL);
    await userEvent.click(output);
    await userEvent.keyboard('++');
    await expect.element(output).toHaveTextContent('2');
    const input = cardLocator(counter).getByLabelText(COUNTER_NOTE_LABEL);
    await userEvent.type(input, '+');
    await userEvent.keyboard('{Control>}0{/Control}');
    await expect.element(output).toHaveTextContent('0');
    await expect.element(input).toHaveValue('+');
  });

  test('在卡里的输入框打字时不触发快捷键', async () => {
    const { counter } = await renderTwoCards();
    const input = cardLocator(counter).getByLabelText(COUNTER_NOTE_LABEL);
    await userEvent.type(input, '+-');
    await expect.element(input).toHaveValue('+-');
    expect(cardLocator(counter).getByLabelText(COUNTER_LABEL).element().textContent).toBe('0');
  });
});
