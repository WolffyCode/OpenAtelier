import '@openatelier/ui/theme.css';
import {
  createClientRoot,
  startWorkbench,
  type GridRect,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import { defineCardType, type CardId } from '@openatelier/sdk';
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
  placeCard,
  renderWorkbench,
  setCardStatus,
  TEST_GRID,
  testNote,
} from '../testing.tsx';
import { CARD_GAP } from '../canvas/grid-geometry.ts';
import styles from './card.module.css';

const LEFT_CARD: GridRect = { col: 0, row: 0, w: 8, h: 8 };
const RIGHT_CARD: GridRect = { col: 10, row: 0, w: 6, h: 6 };
const toast = page.getByRole('status');
const confirmDialog = page.getByRole('alertdialog');

function headerOf(cardId: CardId): Element {
  const header = cardElement(cardId).querySelector('[data-card-header]');
  if (header === null) {
    throw new Error(`卡 ${cardId} 没有标题栏`);
  }
  return header;
}

function addTab(runtime: WorkbenchRuntime, cardId: CardId, cardTypeId: string) {
  const canvasId = activeCanvasIdOf(runtime);
  return runtime.addTabFromType({ canvasId, cardId, cardTypeId });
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

describe('加页签的菜单', () => {
  test('点标题栏的「+」：菜单标题写着当前页签，选一种卡片类型就在这张卡里加一个页签并切过去', async () => {
    const { runtime, note } = await renderTwoCards();
    await userEvent.click(cardLocator(note).getByRole('button', { name: '加一个页签' }));
    const menu = page.getByRole('menu', { name: '加一个页签' });
    await expect.element(menu).toMatchTextContent(/^加一个页签到「便签」/);
    await userEvent.click(page.getByRole('menuitem', { name: '计数器' }));
    await expect.element(cardLocator(note).getByRole('tablist')).toBeInTheDocument();
    const card = cardStateOf(runtime, note);
    expect(card.tabs.map((tab) => tab.component)).toEqual([
      testNote.component.id,
      testCounter.component.id,
    ]);
    expect(card.activeTabId).toBe(card.tabs[1]?.id);
    await expect
      .element(cardLocator(note).getByRole('tab').nth(1))
      .toHaveAttribute('aria-selected', 'true');
  });

  test('右键标题栏打开同一个菜单，分隔线后面是当前页签的组件加的菜单项', async () => {
    const { runtime, counter } = await renderTwoCards();
    const tabId = cardStateOf(runtime, counter).activeTabId;
    const content = runtime.tabContent(tabId);
    if (content?.status !== 'ready') {
      throw new Error('计数器还没建好');
    }
    await content.model.dispatch('increment', {});
    await userEvent.click(headerOf(counter), { button: 'right' });
    const menu = page.getByRole('menu', { name: '加一个页签' });
    await expect.element(menu).toMatchTextContent(/^加一个页签到「计数 1」/);
    expect(menu.element().querySelectorAll('[role="menuitem"]')).toHaveLength(6);
    await userEvent.click(page.getByRole('menuitem', { name: '清零' }));
    await expect.element(cardLocator(counter).getByLabelText(COUNTER_LABEL)).toHaveTextContent('0');
  });

  test('一种卡片类型都没登记时，菜单里写着「还没有可用的卡片」', async () => {
    const runtime = await startWorkbench({
      root: createClientRoot(),
      firstCanvas: { name: '画布 1', icon: 'layout-dashboard' },
    });
    runtime.components.register(testNote.component);
    await renderWorkbench({ runtime });
    await activeCanvasOf(runtime).dispatch('createCard', {
      tab: { component: testNote.component.id, params: {} },
      size: { w: 6, h: 6 },
      viewCol: 0,
    });
    await userEvent.click(page.getByRole('button', { name: '加一个页签' }));
    await expect.element(page.getByRole('menuitem', { name: '还没有可用的卡片' })).toBeDisabled();
  });

  test('加页签失败时在底部提示原因，卡里的页签不变', async () => {
    const { runtime, note } = await renderTwoCards();
    runtime.cardTypes.register(
      defineCardType({
        id: 'openatelier.test/orphan',
        title: '没有组件',
        icon: 'square',
        defaultSize: { w: 6, h: 6 },
        component: 'openatelier.test/nobody',
      }),
    );
    await userEvent.click(cardLocator(note).getByRole('button', { name: '加一个页签' }));
    await userEvent.click(page.getByRole('menuitem', { name: '没有组件' }));
    await expect.element(toast).toMatchTextContent(/^操作没成功：/);
    expect(cardStateOf(runtime, note).tabs).toHaveLength(1);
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
  test('点放大按钮：卡临时铺满画布区，别的卡藏起来，不能拖也不能缩放；再点还原', async () => {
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
    await expect
      .poll(() => noteElement.getBoundingClientRect().width)
      .toBe(areaBox.width - 2 * CARD_GAP);
    expect(noteElement.getBoundingClientRect().height).toBe(areaBox.height - 2 * CARD_GAP);
    expect(cardStateOf(runtime, note)).toMatchObject({ status: 'normal', rect: LEFT_CARD });
    await userEvent.click(cardLocator(note).getByRole('button', { name: '还原' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().maximizedCardId).toBeNull();
    expect(cardElement(counter).getAttribute('data-hidden')).toBe('false');
  });

  test('双击标题栏放大，按 Esc 还原；双击标题栏上的按钮不算', async () => {
    const { runtime, counter } = await renderTwoCards();
    await userEvent.dblClick(cardLocator(counter).getByRole('button', { name: '放大' }));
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
    await userEvent.click(cardLocator(counter).getByRole('button', { name: '加一个页签' }));
    await expect.element(page.getByRole('menu')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => page.getByRole('menu').elements()).toHaveLength(0);
    expect(activeCanvasOf(runtime).getState().maximizedCardId).toBe(counter);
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
    // 画布坐标第 10 列、看到的是第 2 列，所以它此刻在屏幕上是第 8 列
    await expect
      .poll(() => cardStateOf(runtime, counter))
      .toMatchObject({ status: 'pinned', rect: { col: 8, row: 0 } });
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
    await userEvent.click(cardLocator(note).getByRole('button', { name: '加一个页签' }));
    await userEvent.click(page.getByRole('menuitem', { name: '计数器' }));
    await expect.poll(() => cardStateOf(runtime, note).tabs).toHaveLength(2);
    await userEvent.click(cardLocator(counter).getByRole('button', { name: '关闭这张卡' }));
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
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

  test('在卡里的输入框打字时不触发快捷键', async () => {
    const { counter } = await renderTwoCards();
    const input = cardLocator(counter).getByLabelText(COUNTER_NOTE_LABEL);
    await userEvent.type(input, '+-');
    await expect.element(input).toHaveValue('+-');
    expect(cardLocator(counter).getByLabelText(COUNTER_LABEL).element().textContent).toBe('0');
  });
});
