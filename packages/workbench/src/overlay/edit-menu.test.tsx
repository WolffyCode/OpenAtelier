import '@openatelier/ui/theme.css';
import type { WorldRect } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  COUNTER_LABEL,
  COUNTER_NOTE_LABEL,
  registerTestCards,
  testCounter,
} from '../test-cards.tsx';
import { cardElement, cardLocator, placeCard, renderWorkbench } from '../testing.tsx';

const CARD: WorldRect = { x: 12, y: 12, w: 408, h: 308 };
const menu = page.getByRole('menu', { name: '编辑' });
const toastList = page.getByRole('status');
const RIGHT_BUTTON = 2;

async function renderCounter(): Promise<CardId> {
  const { runtime } = await renderWorkbench();
  registerTestCards(runtime);
  const cardId = await placeCard(runtime, CARD, testCounter.cardType.id);
  await expect.element(cardLocator(cardId).getByLabelText(COUNTER_LABEL)).toBeInTheDocument();
  return cardId;
}

function noteInput(cardId: CardId): HTMLInputElement {
  const input = cardLocator(cardId).getByLabelText(COUNTER_NOTE_LABEL).element();
  if (!(input instanceof HTMLInputElement)) {
    throw new Error('计数器的备注应该是一个输入框');
  }
  return input;
}

/** 在卡的内容区里多放一个测试用的框（密码框、只读框）。 */
function extraInput(cardId: CardId, setUp: (input: HTMLInputElement) => void): HTMLInputElement {
  const body = cardElement(cardId).querySelector('[data-card-body]');
  if (body === null) {
    throw new Error('卡没有内容区');
  }
  const input = document.createElement('input');
  setUp(input);
  body.append(input);
  onTestFinished(() => input.remove());
  return input;
}

/** 像用户那样点右键：先按下右键，再来 contextmenu；`at` 不给就像用菜单键打开的那样不带位置。 */
function rightClick(target: Element, at?: { x: number; y: number }): MouseEvent {
  const point = at ?? { x: 0, y: 0 };
  const init = {
    bubbles: true,
    cancelable: true,
    button: RIGHT_BUTTON,
    clientX: point.x,
    clientY: point.y,
  };
  if (at !== undefined) {
    target.dispatchEvent(new PointerEvent('pointerdown', init));
  }
  const event = new MouseEvent('contextmenu', init);
  target.dispatchEvent(event);
  return event;
}

function centerOf(element: Element): { x: number; y: number } {
  const box = element.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/** 菜单里每一项：名字、右边的键、灰没灰；分隔线写成 `'---'`。 */
function menuRows(): string[] {
  return [...menu.element().children].map((child) => {
    if (child.getAttribute('role') === 'separator') {
      return '---';
    }
    const label = child.querySelector('[class*="_label_"]')?.textContent ?? '';
    const key = child.querySelector('[class*="_shortcut_"]')?.textContent;
    const off = child.getAttribute('aria-disabled') === 'true' ? '（灰）' : '';
    return `${label}${key === undefined ? '' : ` ${key}`}${off}`;
  });
}

/** 记下页面上发生的拷贝、剪切进剪贴板的是什么字。 */
function watchClipboardWrites(): string[] {
  const written: string[] = [];
  const record = (): void => {
    const active = document.activeElement;
    const isField = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement;
    const text = isField
      ? active.value.slice(active.selectionStart ?? 0, active.selectionEnd ?? 0)
      : (document.getSelection()?.toString() ?? '');
    written.push(text);
  };
  document.addEventListener('copy', record);
  document.addEventListener('cut', record);
  onTestFinished(() => {
    document.removeEventListener('copy', record);
    document.removeEventListener('cut', record);
  });
  return written;
}

describe('文字框的编辑菜单（需求 0077）', () => {
  test('没选字：撤销、重做｜剪切、拷贝（灰）、粘贴｜全选，写着键；浏览器自己的菜单拦下', async () => {
    const cardId = await renderCounter();
    const input = noteInput(cardId);
    const event = rightClick(input, centerOf(input));
    expect(event.defaultPrevented).toBe(true);
    await expect.element(menu).toBeVisible();
    expect(menuRows()).toEqual([
      '撤销 ⌘Z',
      '重做 ⇧⌘Z',
      '---',
      '剪切 ⌘X（灰）',
      '拷贝 ⌘C（灰）',
      '粘贴 ⌘V',
      '---',
      '全选 ⌘A',
    ]);
  });

  test('选了字：剪切进剪贴板、框里没了，⌘Z 撤得回来；拷贝进剪贴板、框里不变', async () => {
    const cardId = await renderCounter();
    const input = noteInput(cardId);
    await userEvent.fill(input, '你好世界');
    const written = watchClipboardWrites();
    input.setSelectionRange(2, 4);
    rightClick(input, centerOf(input));
    await userEvent.click(page.getByRole('menuitem', { name: /^拷贝/u }));
    expect(written).toEqual(['世界']);
    expect(input.value).toBe('你好世界');
    input.setSelectionRange(0, 2);
    rightClick(input, centerOf(input));
    await userEvent.click(page.getByRole('menuitem', { name: /^剪切/u }));
    expect(written).toEqual(['世界', '你好']);
    expect(input.value).toBe('世界');
    rightClick(input, centerOf(input));
    await userEvent.click(page.getByRole('menuitem', { name: /^撤销/u }));
    expect(input.value).toBe('你好世界');
  });

  test('粘贴：剪贴板里的字插在光标处；读不了剪贴板时提示用键盘，框里不变', async () => {
    const cardId = await renderCounter();
    const input = noteInput(cardId);
    await userEvent.fill(input, '你好');
    const readText = vi.spyOn(navigator.clipboard, 'readText').mockResolvedValue('世界');
    onTestFinished(() => readText.mockRestore());
    input.setSelectionRange(2, 2);
    rightClick(input, centerOf(input));
    await userEvent.click(page.getByRole('menuitem', { name: /^粘贴/u }));
    await expect.poll(() => input.value).toBe('你好世界');
    readText.mockRejectedValue(new DOMException('不让读', 'NotAllowedError'));
    rightClick(input, centerOf(input));
    await userEvent.click(page.getByRole('menuitem', { name: /^粘贴/u }));
    await expect.element(toastList).toMatchTextContent(/按 ⌘V 粘贴/u);
    expect(input.value).toBe('你好世界');
  });

  test('只读的框只有拷贝、全选；密码框不能剪切、拷贝', async () => {
    const cardId = await renderCounter();
    const readOnly = extraInput(cardId, (input) => {
      input.readOnly = true;
      input.value = '只能看';
    });
    rightClick(readOnly, centerOf(readOnly));
    await expect.element(menu).toBeVisible();
    expect(menuRows()).toEqual(['拷贝 ⌘C（灰）', '---', '全选 ⌘A']);
    await userEvent.keyboard('{Escape}');
    const secret = extraInput(cardId, (input) => {
      input.type = 'password';
      input.value = 'abc';
    });
    secret.setSelectionRange(0, 3);
    rightClick(secret, centerOf(secret));
    await expect.element(menu).toBeVisible();
    expect(menuRows()).toEqual([
      '撤销 ⌘Z',
      '重做 ⇧⌘Z',
      '---',
      '剪切 ⌘X（灰）',
      '拷贝 ⌘C（灰）',
      '粘贴 ⌘V',
      '---',
      '全选 ⌘A',
    ]);
  });

  test('用菜单键打开（不带位置）：菜单出在框的下边', async () => {
    const cardId = await renderCounter();
    const input = noteInput(cardId);
    input.focus();
    rightClick(input);
    await expect.element(menu).toBeVisible();
    const box = input.getBoundingClientRect();
    const placed = menu.element().getBoundingClientRect();
    expect(Math.abs(placed.left - box.left)).toBeLessThan(box.width);
    expect(placed.top).toBeGreaterThanOrEqual(box.top);
  });
});

describe('选中的文字（需求 0077）', () => {
  test('卡片内容区里的字默认能用鼠标选；外壳的标题栏照旧不能选', async () => {
    const cardId = await renderCounter();
    const output = cardLocator(cardId).getByLabelText(COUNTER_LABEL).element();
    expect(getComputedStyle(output).userSelect).toBe('text');
    const header = cardElement(cardId).querySelector('[data-card-header]');
    if (header === null) {
      throw new Error('卡没有标题栏');
    }
    expect(getComputedStyle(header).userSelect).toBe('none');
  });

  test('右键之前已经选中了一段不能改的字，在它上面右键：只有「拷贝」，点了进剪贴板', async () => {
    const cardId = await renderCounter();
    const output = cardLocator(cardId).getByLabelText(COUNTER_LABEL).element();
    const range = document.createRange();
    range.selectNodeContents(output);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
    const written = watchClipboardWrites();
    const event = rightClick(output, centerOf(output));
    expect(event.defaultPrevented).toBe(true);
    await expect.element(menu).toBeVisible();
    expect(menuRows()).toEqual(['拷贝 ⌘C']);
    await userEvent.click(page.getByRole('menuitem', { name: /^拷贝/u }));
    expect(written).toEqual(['0']);
  });

  test('按下右键时还没有选区（右键顺手选中的不算）：不出编辑菜单，照旧交给组件', async () => {
    const cardId = await renderCounter();
    const output = cardLocator(cardId).getByLabelText(COUNTER_LABEL).element();
    document.getSelection()?.removeAllRanges();
    const at = centerOf(output);
    output.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        button: RIGHT_BUTTON,
        clientX: at.x,
        clientY: at.y,
      }),
    );
    const range = document.createRange();
    range.selectNodeContents(output);
    document.getSelection()?.addRange(range);
    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: RIGHT_BUTTON,
      clientX: at.x,
      clientY: at.y,
    });
    output.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(menu.elements()).toHaveLength(0);
  });
});
