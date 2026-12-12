import '@openatelier/ui/theme.css';
import { CARD_GAP, type WorldRect, type WorkbenchRuntime } from '@openatelier/client-core';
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
  cameraOnScreen,
  canvasArea,
  cardRectOf,
  cardElement,
  cardLocator,
  cardStateOf,
  addTabOfType,
  placeCard,
  renderWorkbench,
  TEST_GRID,
  waitForNextWheelGesture,
} from '../testing.tsx';
import styles from './card.module.css';

// 这两张卡宽得能把标题栏的按钮全摆出来；窄卡把按钮收进「⋯」另有一组用例
const LEFT_CARD: WorldRect = { x: 12, y: 12, w: 348, h: 308 };
const RIGHT_CARD: WorldRect = { x: 432, y: 12, w: 348, h: 228 };
// 168 像素：除了「联动」「关闭」，别的按钮都收进「⋯」
const NARROW_CARD: WorldRect = { x: 12, y: 12, w: 168, h: 228 };
// 228 像素：还能摆出一个「放大」
const confirmDialog = page.getByRole('alertdialog');
// 三个页签放得下全部名字、按钮却放不全的宽度（420 像素）
const WIDE_TABS_CARD: WorldRect = { x: 12, y: 12, w: 408, h: 228 };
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

async function renderOneCard(rect: WorldRect): Promise<{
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

/** 点一下卡的内容选中它（蓝边框）。 */
async function selectCard(cardId: CardId): Promise<void> {
  const body = cardLocator(cardId).element().querySelector('[data-card-body]');
  body?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  await expect.element(cardLocator(cardId)).toHaveAttribute('data-focused', 'true');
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
    expect(runtime.componentHost.content(counterTab.id)).toBeUndefined();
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
    expect(cardRectOf(runtime, note)).toEqual(LEFT_CARD);
    expect(confirmDialog.elements()).toHaveLength(0);
  });

  test('按在下面那张卡的「关闭这张卡」上：只选中、不置顶（不白写一次），点完照样关掉', async () => {
    const { runtime, note, counter } = await renderTwoCards();
    expect(cardStateOf(runtime, note).z).toBeLessThan(cardStateOf(runtime, counter).z);
    const zBefore = cardStateOf(runtime, note).z;
    const close = cardLocator(note).getByRole('button', { name: '关闭这张卡' }).element();
    close.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    await expect.poll(() => cardElement(note).getAttribute('data-focused')).toBe('true');
    expect(cardStateOf(runtime, note).z).toBe(zBefore);
    await userEvent.click(cardLocator(note).getByRole('button', { name: '关闭这张卡' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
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

// 放大的卡让开浮岛那一条：浮岛默认贴在下边，让下面 56（需求 0195）
const ISLAND_BAND = 56;

describe('放大', () => {
  test('点放大按钮：卡临时铺满画布区（让开下边浮岛那一条，需求 0195），别的卡藏起来，不能拖也不能缩放；再点还原', async () => {
    const { runtime, note, counter } = await renderTwoCards();
    await userEvent.click(cardLocator(note).getByRole('button', { name: '放大' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().maximizedCardId).toBe(note);
    const noteElement = cardElement(note);
    expect(noteElement.getAttribute('data-maximized')).toBe('true');
    expect(cardElement(counter).getAttribute('data-hidden')).toBe('true');
    expect(noteElement.querySelectorAll('[data-edge]')).toHaveLength(0);
    expect(noteElement.getAttribute('data-movable')).toBe('false');
    await expect.element(cardLocator(note).getByText('临时放大 · Esc 还原')).toBeVisible();
    const areaBox = canvasArea().getBoundingClientRect();
    await expect.poll(() => noteElement.getBoundingClientRect().width).toBe(areaBox.width);
    expect(noteElement.getBoundingClientRect().height).toBe(areaBox.height - ISLAND_BAND);
    expect(noteElement.getBoundingClientRect().left).toBe(areaBox.left);
    expect(cardRectOf(runtime, note)).toEqual(LEFT_CARD);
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

describe('窄卡的标题栏', () => {
  test('宽到都放得下时按钮全摆出来，没有「⋯」', async () => {
    const { note } = await renderTwoCards();
    expect(headerButtonNames(note)).toEqual(['联动', '新增页签', '放大', '关闭这张卡']);
  });

  test('窄到放不下时只留「联动」和「关闭」，别的收进「⋯」，菜单里按标题栏上的顺序列', async () => {
    const { cardId } = await renderOneCard(NARROW_CARD);
    expect(headerButtonNames(cardId)).toEqual(['联动', '更多', '关闭这张卡']);
    await userEvent.click(cardLocator(cardId).getByRole('button', { name: '更多' }));
    await expect.element(page.getByRole('menu', { name: '更多' })).toBeInTheDocument();
    expect(menuItemTexts()).toEqual(['新增页签', '放大']);
  });

  test('「⋯」点一下开、再点一下关（需求 0075）', async () => {
    const { cardId } = await renderOneCard(NARROW_CARD);
    const more = cardLocator(cardId).getByRole('button', { name: '更多' });
    await userEvent.click(more);
    await expect.element(page.getByRole('menu', { name: '更多' })).toBeInTheDocument();
    await userEvent.click(more);
    await expect.element(page.getByRole('menu', { name: '更多' })).not.toBeInTheDocument();
  });

  test('收进「⋯」的按钮从菜单里点照样管用：点「新增页签」加一个空白页签', async () => {
    const { runtime, cardId } = await renderOneCard(NARROW_CARD);
    await userEvent.click(cardLocator(cardId).getByRole('button', { name: '更多' }));
    await userEvent.click(page.getByRole('menuitem', { name: '新增页签' }));
    await expect.poll(() => cardStateOf(runtime, cardId).tabs).toHaveLength(2);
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

  test('选中的卡、页签条放不下：滚轮只横着滚页签条，滚到头了停住，画布不动（需求 0073）；按着 Shift 是横着平移画布（需求 0082）', async () => {
    const { cardId } = await renderNarrowCardWithFourTabs();
    await expect.poll(() => isTabInView(cardId, 3)).toBe(true);
    await selectCard(cardId);
    const strip = cardLocator(cardId).getByRole('tablist').element();
    strip.dispatchEvent(verticalWheel(-strip.scrollWidth));
    expect(strip.scrollLeft).toBe(0);
    expect(isTabInView(cardId, 0)).toBe(true);
    expect(cameraOnScreen()).toMatchObject({ x: 0, y: 0 });
    strip.dispatchEvent(verticalWheel(strip.scrollWidth));
    expect(isTabInView(cardId, 3)).toBe(true);
    const pastTheEnd = verticalWheel(TEST_GRID.colPx);
    strip.dispatchEvent(pastTheEnd);
    expect(pastTheEnd.defaultPrevented).toBe(true);
    expect(cameraOnScreen()).toMatchObject({ x: 0, y: 0 });
    // 新的一下按着 Shift 归画布：横着平移，页签条不动（需求 0082）
    await waitForNextWheelGesture();
    const stripBefore = strip.scrollLeft;
    strip.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: TEST_GRID.colPx,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await expect.poll(() => cameraOnScreen().x).toBe(TEST_GRID.colPx);
    expect(strip.scrollLeft).toBe(stripBefore);
  });

  test('镜头动着的时候页签条不当滚动容器、滚动位置不变；停下就恢复能滚（需求 0189）', async () => {
    const { runtime, cardId } = await renderNarrowCardWithFourTabs();
    await expect.poll(() => isTabInView(cardId, 3)).toBe(true);
    const strip = cardLocator(cardId).getByRole('tablist').element();
    const scrolled = strip.scrollLeft;
    expect(scrolled).toBeGreaterThan(0);
    expect(getComputedStyle(strip).overflowX).toBe('auto');
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: { x: 10, y: 0, zoom: 0.9 } });
    await expect.poll(() => getComputedStyle(strip).overflowX).toBe('hidden');
    expect(strip.scrollLeft).toBe(scrolled);
    await expect.poll(() => getComputedStyle(strip).overflowX).toBe('auto');
    expect(strip.scrollLeft).toBe(scrolled);
  });

  test('没选中的卡的页签条上滚轮是平移画布，页签条不动；捏合（按着 ⌃ 的滚轮）在页签条上照样缩放画布', async () => {
    const { cardId } = await renderNarrowCardWithFourTabs();
    await expect.poll(() => isTabInView(cardId, 3)).toBe(true);
    const strip = cardLocator(cardId).getByRole('tablist').element();
    const stripBefore = strip.scrollLeft;
    strip.dispatchEvent(verticalWheel(TEST_GRID.colPx));
    await expect.poll(() => cameraOnScreen().y).toBe(TEST_GRID.colPx);
    expect(strip.scrollLeft).toBe(stripBefore);
    await selectCard(cardId);
    await waitForNextWheelGesture();
    strip.dispatchEvent(
      new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true }),
    );
    await expect.poll(() => cameraOnScreen().zoom).toBeGreaterThan(1);
    expect(strip.scrollLeft).toBe(stripBefore);
  });

  test('一下手势从空白处开始平移，滑过选中的卡的页签条照样平移，页签条不动（设计第 11.3 节）', async () => {
    const { cardId } = await renderNarrowCardWithFourTabs();
    await expect.poll(() => isTabInView(cardId, 3)).toBe(true);
    await selectCard(cardId);
    await waitForNextWheelGesture();
    const strip = cardLocator(cardId).getByRole('tablist').element();
    const stripBefore = strip.scrollLeft;
    canvasArea().dispatchEvent(verticalWheel(10));
    strip.dispatchEvent(verticalWheel(10));
    await expect.poll(() => cameraOnScreen().y).toBe(20);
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
    // 卡片占几列由像素宽度按一格多大反推（需求 0186）
    const cols = (RIGHT_CARD.w + CARD_GAP) / TEST_GRID.colPx;
    await expect.element(output).toHaveAttribute('data-cols', String(cols));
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
