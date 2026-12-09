import '@openatelier/ui/theme.css';
import type { GridRect, WorkbenchRuntime } from '@openatelier/client-core';
import type { CardId, TabId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { COUNTER_LABEL, registerTestCards, testCounter } from '../test-cards.tsx';
import {
  activeCanvasIdOf,
  addTabOfType,
  cardElement,
  cardLocator,
  cardStateOf,
  placeCard,
  renderWorkbench,
} from '../testing.tsx';

// 宽得能把标题栏的按钮全摆出来
const WIDE_CARD: GridRect = { col: 0, row: 0, w: 14, h: 8 };
const menu = page.getByRole('menu');
// 改过名的页签，菜单第一段到「联动设置…」为止有几项
const FIRST_ITEMS_WHEN_RENAMED = 4;

/** 菜单里的一行读出来的样子：名字、右边写的说明和键、灰没灰、红没红。 */
interface MenuRow {
  readonly label: string;
  readonly hint?: string;
  readonly shortcut?: string;
  readonly isDisabled?: true;
  readonly isDanger?: true;
}

// 一项里的名字、图标、说明、快捷键各有自己的样式类
function readRow(item: Element): MenuRow {
  const label = item.querySelector('[class*="_label_"]')?.textContent ?? '';
  const hint = item.querySelector('[class*="_hint_"]')?.textContent;
  const shortcut = item.querySelector('[class*="_shortcut_"]')?.textContent;
  return {
    label,
    ...(hint === undefined ? {} : { hint }),
    ...(shortcut === undefined ? {} : { shortcut }),
    ...(item.getAttribute('aria-disabled') === 'true' ? { isDisabled: true } : {}),
    ...(item.getAttribute('data-danger') === 'true' ? { isDanger: true } : {}),
  };
}

/** 打开着的菜单从上到下：每一项读成 {@link MenuRow}，分隔线写成 `'---'`。 */
function menuRows(): (MenuRow | '---')[] {
  const panel = menu.element();
  return [...panel.children].map((child) =>
    child.getAttribute('role') === 'separator' ? '---' : readRow(child),
  );
}

function labels(): string[] {
  return menuRows().flatMap((row) => (row === '---' ? [] : [row.label]));
}

function headerOf(cardId: CardId): HTMLElement {
  const header = cardElement(cardId).querySelector<HTMLElement>('[data-card-header]');
  if (header === null) {
    throw new Error(`卡 ${cardId} 没有标题栏`);
  }
  return header;
}

async function renderCounterCard(): Promise<{ runtime: WorkbenchRuntime; cardId: CardId }> {
  const { runtime } = await renderWorkbench();
  registerTestCards(runtime);
  const cardId = await placeCard(runtime, WIDE_CARD, testCounter.cardType.id);
  await expect.element(cardLocator(cardId).getByLabelText(COUNTER_LABEL)).toBeInTheDocument();
  return { runtime, cardId };
}

async function countUp(runtime: WorkbenchRuntime, cardId: CardId): Promise<void> {
  const content = runtime.tabContent(cardStateOf(runtime, cardId).activeTabId);
  if (content?.status !== 'ready') {
    throw new Error('计数器还没建好');
  }
  await content.model.dispatch('increment', {});
}

function tabAliasOf(runtime: WorkbenchRuntime, cardId: CardId, tabId: TabId): string | undefined {
  const tab = cardStateOf(runtime, cardId).tabs.find(({ id }) => id === tabId);
  return tab?.kind === 'content' ? tab.alias : undefined;
}

async function rightClick(element: Element): Promise<void> {
  await userEvent.click(element, { button: 'right' });
  await expect.element(menu).toBeVisible();
}

describe('页签的右键菜单（需求 0075）', () => {
  test('分三段：卡片的操作 → 这个页签自己的 → 关闭；组件的项按状态列、灰、写键、标红，不同组之间有分隔线', async () => {
    const { cardId } = await renderCounterCard();
    await rightClick(cardLocator(cardId).getByTitle('计数 0').element());
    expect(menuRows()).toEqual([
      { label: '新增页签', shortcut: '⌘T' },
      { label: '重命名页签…', hint: '只改页签上的名字' },
      { label: '联动设置…' },
      '---',
      { label: '固定' },
      { label: '悬浮' },
      { label: '放大', shortcut: '⇧⌘↩' },
      '---',
      { label: '加一', shortcut: '+' },
      '---',
      { label: '清零', shortcut: '⌃0', isDisabled: true, isDanger: true },
      '---',
      { label: '关闭页签', shortcut: '⌘W' },
      { label: '关闭这张卡' },
    ]);
  });

  test('组件的项跟着页签模型此刻的状态：计数大于零才列「减一」、「清零」能点；点了调它的命令', async () => {
    const { runtime, cardId } = await renderCounterCard();
    await countUp(runtime, cardId);
    await rightClick(cardLocator(cardId).getByTitle('计数 1').element());
    expect(labels()).toContain('减一');
    await userEvent.click(page.getByRole('menuitem', { name: /^清零/u }));
    await expect.element(cardLocator(cardId).getByLabelText(COUNTER_LABEL)).toHaveTextContent('0');
  });

  test('标题栏空白处、标题栏的按钮上右键，出当前页签的同一份菜单，当前页签描一圈线；菜单关了线就撤掉', async () => {
    const { cardId } = await renderCounterCard();
    const title = cardLocator(cardId).getByTitle('计数 0').element();
    await rightClick(title);
    const onTab = labels();
    await userEvent.keyboard('{Escape}');
    const header = headerOf(cardId);
    const box = header.getBoundingClientRect();
    await userEvent.click(header, {
      button: 'right',
      position: { x: box.width / 2, y: box.height / 2 },
    });
    await expect.element(menu).toBeVisible();
    expect(labels()).toEqual(onTab);
    expect(title.closest('[data-sole-tab-id]')?.getAttribute('data-menu-target')).toBe('true');
    await userEvent.keyboard('{Escape}');
    await expect.element(menu).not.toBeInTheDocument();
    expect(title.closest('[data-sole-tab-id]')?.hasAttribute('data-menu-target')).toBe(false);
    await rightClick(cardLocator(cardId).getByRole('button', { name: '固定' }).element());
    expect(labels()).toEqual(onTab);
  });

  test('几个页签时右键哪个就是哪个的菜单；「关闭其他页签」只留它，它成了当前页签', async () => {
    const { runtime, cardId } = await renderCounterCard();
    const canvasId = activeCanvasIdOf(runtime);
    await addTabOfType(runtime, { canvasId, cardId, cardTypeId: testCounter.cardType.id });
    const [first] = cardStateOf(runtime, cardId).tabs;
    if (first === undefined) {
      throw new Error('卡里应该有页签');
    }
    const firstTab = cardElement(cardId).querySelector(`[data-tab-id="${first.id}"]`);
    if (firstTab === null) {
      throw new Error('页签条上没有第一个页签');
    }
    await rightClick(firstTab);
    expect(firstTab.getAttribute('data-menu-target')).toBe('true');
    expect(labels()).toEqual(expect.arrayContaining(['关闭其他页签']));
    await userEvent.click(page.getByRole('menuitem', { name: /^关闭其他页签/u }));
    await expect
      .poll(() => cardStateOf(runtime, cardId).tabs.map((tab) => tab.id))
      .toEqual([first.id]);
    expect(cardStateOf(runtime, cardId).activeTabId).toBe(first.id);
  });

  test('空白页签没有「联动设置…」，也没有自己那段', async () => {
    const { runtime, cardId } = await renderCounterCard();
    await userEvent.click(cardLocator(cardId).getByRole('button', { name: '新增页签' }));
    await expect.poll(() => cardStateOf(runtime, cardId).tabs).toHaveLength(2);
    const blank = cardStateOf(runtime, cardId).tabs[1];
    const blankTab = cardElement(cardId).querySelector(`[data-tab-id="${blank?.id ?? ''}"]`);
    if (blankTab === null) {
      throw new Error('页签条上没有空白页签');
    }
    await rightClick(blankTab);
    expect(labels()).toEqual([
      '新增页签',
      '固定',
      '悬浮',
      '放大',
      '关闭页签',
      '关闭其他页签',
      '关闭这张卡',
    ]);
  });
});

describe('页签菜单里的重命名页签、恢复原名（需求 0129）', () => {
  test('选「重命名页签…」：页签原地变成输入框，改好 ↩ 存成别名；改过名的菜单标签写别名，多一项「恢复原名「原名」」，选它去掉别名', async () => {
    const { runtime, cardId } = await renderCounterCard();
    const tabId = cardStateOf(runtime, cardId).activeTabId;
    await rightClick(cardLocator(cardId).getByTitle('计数 0').element());
    expect(labels()).not.toContain('恢复原名「计数 0」');
    await userEvent.click(page.getByRole('menuitem', { name: /^重命名页签…/u }));
    const nameField = page.getByRole('textbox', { name: '页签的名字' });
    await expect.element(nameField).toHaveFocus();
    await userEvent.keyboard('周报{Enter}');
    await expect.poll(() => tabAliasOf(runtime, cardId, tabId)).toBe('周报');

    await rightClick(cardLocator(cardId).getByTitle('周报（原名：计数 0）').element());
    expect(menu.element().getAttribute('aria-label')).toBe('「周报」的菜单');
    expect(menuRows().slice(0, FIRST_ITEMS_WHEN_RENAMED)).toEqual([
      { label: '新增页签', shortcut: '⌘T' },
      { label: '重命名页签…', hint: '只改页签上的名字' },
      { label: '恢复原名「计数 0」' },
      { label: '联动设置…' },
    ]);
    await userEvent.click(page.getByRole('menuitem', { name: '恢复原名「计数 0」' }));
    await expect.poll(() => tabAliasOf(runtime, cardId, tabId)).toBeUndefined();
    await expect.element(cardLocator(cardId).getByTitle('计数 0')).toBeInTheDocument();
  });
});

describe('没有东西的地方右键（需求 0075）', () => {
  test('卡片内容里组件没处理的地方：不出菜单，浏览器自带的也拦下（文字框里出编辑菜单，见需求 0077）', async () => {
    const { cardId } = await renderCounterCard();
    const output = cardLocator(cardId).getByLabelText(COUNTER_LABEL).element();
    const onContent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    output.dispatchEvent(onContent);
    expect(onContent.defaultPrevented).toBe(true);
    expect(menu.elements()).toHaveLength(0);
  });
});
