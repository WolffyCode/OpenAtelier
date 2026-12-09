import '@openatelier/ui/theme.css';
import type { CardId } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import {
  centerOf,
  firePointer,
  movePointer,
  pressAndDrag,
  releasePointer,
  type Point,
} from '../pointer-testing.ts';
import { activeCanvasOf, cardElement, cardRectOf, cardStateOf } from '../testing.tsx';
import { headerOf, LEFT_CARD, renderTwoCards, RIGHT_CARD } from './drag-testing.ts';

// 停够合并要的 0.12 秒再多一点
const PAST_DWELL_MS = 200;
const PAST_THRESHOLD_PX = 6;

function bodyOf(cardId: CardId): Element {
  const body = cardElement(cardId).querySelector('[data-card-body]');
  if (body === null) {
    throw new Error(`卡 ${cardId} 没有内容区`);
  }
  return body;
}

/** 按住标题栏左边一点（不在按钮、页签上），拖到 `to`，不松手。 */
function dragHeaderTo(cardId: CardId, to: Point): void {
  const box = headerOf(cardId).getBoundingClientRect();
  const from = { x: box.left + 8, y: box.top + box.height / 2 };
  pressAndDrag(headerOf(cardId), from, to);
}

function rightHeaderSpot(right: CardId): Point {
  const box = headerOf(right).getBoundingClientRect();
  return { x: box.left + box.width - 80, y: box.top + box.height / 2 };
}

function waitPastDwell(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, PAST_DWELL_MS);
  });
}

/** 对齐参考线那一层此刻画了几样（需求 0192）。 */
function snapGuideCount(): number {
  return document.querySelector('[data-snap-guides]')?.childElementCount ?? 0;
}

describe('合并只认标题栏（需求 0188）', () => {
  test('停在别的卡的标题栏上 0.12 秒：拖着的卡淡出成小条，目标标题栏染绿；松手页签都并过去，拖着的卡没了', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const [leftTab] = cardStateOf(runtime, left).tabs;
    const to = rightHeaderSpot(right);
    dragHeaderTo(left, to);
    expect(cardElement(right).getAttribute('data-merge-target')).toBe('false');
    // 顶边跟右边那张对齐，先出对齐参考线（需求 0192）
    expect(snapGuideCount()).toBeGreaterThan(0);
    await expect.element(cardElement(right)).toHaveAttribute('data-merge-target', 'true');
    expect(cardElement(left).dataset.merging).toBe('true');
    // 要并进去了，卡缩成小条，参考线擦掉
    expect(snapGuideCount()).toBe(0);
    await expect.element(page.getByText('松手并成页签')).toBeInTheDocument();
    releasePointer(to);
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
    const merged = cardStateOf(runtime, right);
    expect(merged.tabs.map((tab) => tab.id)).toContain(leftTab?.id);
    expect(merged.activeTabId).toBe(leftTab?.id);
    expect(merged.rect).toEqual(RIGHT_CARD);
  });

  test('缩小以后标题栏这一条至少按屏幕 22 像素算：指着标题栏下面一点也能并进去', async () => {
    const { runtime, left, right } = await renderTwoCards();
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: { x: 0, y: 0, zoom: 0.5 } });
    await expect
      .poll(() => cardElement(right).getBoundingClientRect().width)
      .toBeCloseTo(RIGHT_CARD.w / 2, 0);
    const header = headerOf(right).getBoundingClientRect();
    const card = cardElement(right).getBoundingClientRect();
    // 标题栏画出来不到 20 像素高，指在离卡顶 20 像素的地方
    expect(header.height).toBeLessThan(20);
    const to = { x: header.left + header.width - 30, y: card.top + 20 };
    dragHeaderTo(left, to);
    await expect.element(cardElement(right)).toHaveAttribute('data-merge-target', 'true');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    releasePointer(to);
  });

  test('缩到 20% 时标题栏在屏幕上只剩几像素：瞄的那一条按屏幕至少 22 像素高，停在卡顶下面 15 像素照样并（需求 0189）', async () => {
    const { runtime, left, right } = await renderTwoCards();
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: { x: 0, y: 0, zoom: 0.2 } });
    await expect.poll(() => cardElement(right).getBoundingClientRect().width).toBeCloseTo(60);
    const rightBox = cardElement(right).getBoundingClientRect();
    const to = { x: rightBox.left + rightBox.width / 2, y: rightBox.top + 15 };
    pressAndDrag(cardElement(left), centerOf(cardElement(left)), to);
    await expect.element(cardElement(right)).toHaveAttribute('data-merge-target', 'true');
    releasePointer(to);
    await expect.poll(() => activeCanvasOf(runtime).getState().cards).toHaveLength(1);
  });

  test('标题栏上没停够就松手：不合并，叠在那里', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const to = rightHeaderSpot(right);
    dragHeaderTo(left, to);
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, left).x).not.toBe(LEFT_CARD.x);
    expect(activeCanvasOf(runtime).getState().cards).toHaveLength(2);
    expect(cardElement(right).getAttribute('data-merge-target')).toBe('false');
  });

  test('落在别的卡的卡身上停多久都是叠放，不合并', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const to = centerOf(bodyOf(right));
    dragHeaderTo(left, to);
    await waitPastDwell();
    expect(cardElement(right).getAttribute('data-merge-target')).toBe('false');
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, left).x).not.toBe(LEFT_CARD.x);
    expect(activeCanvasOf(runtime).getState().cards).toHaveLength(2);
  });

  test('停够了又挪开：不再并，绿色退掉；Esc 取消时卡滑回原处、不再淡出', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const to = rightHeaderSpot(right);
    dragHeaderTo(left, to);
    await expect.element(cardElement(right)).toHaveAttribute('data-merge-target', 'true');
    movePointer(centerOf(bodyOf(right)));
    await expect.element(cardElement(right)).toHaveAttribute('data-merge-target', 'false');
    expect(cardElement(left).dataset.merging).toBeUndefined();
    movePointer(to);
    await expect.element(cardElement(right)).toHaveAttribute('data-merge-target', 'true');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    releasePointer(to);
    expect(cardElement(left).dataset.merging).toBeUndefined();
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
    expect(activeCanvasOf(runtime).getState().cards).toHaveLength(2);
  });
});

describe('⌃ 拖和 ⌃ 点（需求 0188）', () => {
  test('⌃ 拖卡的内容：挪这张卡，内容收不到这次按下', async () => {
    const { runtime, left } = await renderTwoCards();
    const body = bodyOf(left);
    const onPointerDown = vi.fn<() => void>();
    body.addEventListener('pointerdown', onPointerDown);
    const from = centerOf(body);
    firePointer('pointerdown', body, { ...from, isControlHeld: true });
    firePointer('pointermove', window, {
      x: from.x,
      y: from.y + PAST_THRESHOLD_PX,
      isControlHeld: true,
    });
    firePointer('pointermove', window, { x: from.x + 150, y: from.y + 80, isControlHeld: true });
    releasePointer({ x: from.x + 150, y: from.y + 80 });
    await expect.poll(() => cardRectOf(runtime, left).x).toBeCloseTo(LEFT_CARD.x + 150, 0);
    expect(cardRectOf(runtime, left).y).toBeCloseTo(LEFT_CARD.y + 80, 0);
    expect(onPointerDown).not.toHaveBeenCalled();
  });

  test('⌃ 点卡里不拖：右键补发给按下的那个元素，跟着的点击吞掉，卡不动', async () => {
    const { runtime, left } = await renderTwoCards();
    const body = bodyOf(left);
    const onContextMenu = vi.fn<(event: Event) => void>();
    const onClick = vi.fn<() => void>();
    body.addEventListener('contextmenu', onContextMenu);
    body.addEventListener('click', onClick);
    const at = centerOf(body);
    // 浏览器在按下那一刻真发的右键（isTrusted）被压住，这在端到端里验；合成事件不算浏览器发的，这里只验松手时补发
    firePointer('pointerdown', body, { ...at, isControlHeld: true });
    expect(onContextMenu).not.toHaveBeenCalled();
    firePointer('pointerup', window, { ...at, isControlHeld: true });
    expect(onContextMenu).toHaveBeenCalledOnce();
    const replayed = onContextMenu.mock.calls[0]?.[0];
    expect(replayed).toBeInstanceOf(MouseEvent);
    expect(replayed instanceof MouseEvent ? replayed.clientX : Number.NaN).toBeCloseTo(at.x, 0);
    body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(onClick).not.toHaveBeenCalled();
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
  });

  test('⌃ 拖空白处：平移画布，不改选中', async () => {
    const { runtime, left } = await renderTwoCards();
    firePointer('pointerdown', bodyOf(left), centerOf(bodyOf(left)));
    releasePointer(centerOf(bodyOf(left)));
    await expect.element(cardElement(left)).toHaveAttribute('data-focused', 'true');
    const area = document.querySelector('[data-canvas-area]');
    if (area === null) {
      throw new Error('没有画布区');
    }
    const from = {
      x: area.getBoundingClientRect().left + 600,
      y: area.getBoundingClientRect().top + 400,
    };
    firePointer('pointerdown', area, { ...from, isControlHeld: true });
    firePointer('pointermove', window, {
      x: from.x,
      y: from.y + PAST_THRESHOLD_PX,
      isControlHeld: true,
    });
    firePointer('pointermove', window, { x: from.x - 100, y: from.y - 40, isControlHeld: true });
    releasePointer({ x: from.x - 100, y: from.y - 40 });
    await expect
      .poll(() => cardElement(left).getBoundingClientRect().left)
      .toBeLessThan(area.getBoundingClientRect().left);
    expect(cardElement(left).getAttribute('data-focused')).toBe('true');
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
  });
});

describe('拖到画布区边上自动平移（需求 0188）', () => {
  test('拖着卡停在右边最边上：停一会儿后画布往右走，卡还贴着指针', async () => {
    const { left } = await renderTwoCards();
    const area = document.querySelector('[data-canvas-area]')?.getBoundingClientRect();
    if (area === undefined) {
      throw new Error('没有画布区');
    }
    const edge = { x: area.right - 4, y: area.top + 300 };
    dragHeaderTo(left, edge);
    const grabbedLeft = cardElement(left).getBoundingClientRect().left;
    await expect
      .poll(() => cardElement(left).getBoundingClientRect().left, { timeout: 2000 })
      .toBeCloseTo(grabbedLeft, 0);
    const world = document.querySelector<HTMLElement>('[data-canvas-world]');
    await expect.poll(() => world?.style.transform ?? '').not.toContain('translate(0px, 0px)');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    releasePointer(edge);
  });
});
