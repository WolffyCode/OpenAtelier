import '@openatelier/ui/theme.css';
import type { CardId } from '@openatelier/sdk';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  centerOf,
  firePointer,
  movePointer,
  pressAndDrag,
  releasePointer,
  type Point,
} from '../pointer-testing.ts';
import {
  activeCanvasOf,
  cameraOnScreen,
  cardElement,
  cardRectOf,
  cardStateOf,
  placeCard,
  renderWorkbench,
} from '../testing.tsx';
import { headerOf, LEFT_CARD, renderTwoCards, RIGHT_CARD } from './drag-testing.ts';

// 停够合并要的 0.12 秒再多一点
const PAST_DWELL_MS = 200;
// 镜头飞一趟最长 560 毫秒，再多等一点
const PAST_FLIGHT_MS = 600;
// 很远的一张卡：看全部要飞好一段
const FAR_CARD = { x: 6000, y: 4000, w: 300, h: 240 };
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

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function waitPastDwell(): Promise<void> {
  return wait(PAST_DWELL_MS);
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

/** 画布区的元素。 */
function canvasAreaElement(): Element {
  const area = document.querySelector('[data-canvas-area]');
  if (area === null) {
    throw new Error('没有画布区');
  }
  return area;
}

/** 按着 ⌘ 在 `target` 上的 `from` 处按下，过了拖动阈值以后把指针一路派到 `path` 上各点（各点派给各自的元素），不松手。 */
function modifierDrag(
  target: Element,
  from: Point,
  path: readonly { at: Point; over: EventTarget }[],
): void {
  firePointer('pointerdown', target, { ...from, isModifierHeld: true });
  firePointer('pointermove', window, {
    x: from.x,
    y: from.y + PAST_THRESHOLD_PX,
    isModifierHeld: true,
  });
  for (const step of path) {
    firePointer('pointermove', step.over, { ...step.at, isModifierHeld: true });
  }
}

describe('⌘ 拖是平移、⌘ 点交还卡片、⌃ 交还系统（需求 0217）', () => {
  test('⌘ 拖卡身：平移画布，卡不挪，卡里的内容收不到这次按下', async () => {
    const { runtime, left } = await renderTwoCards();
    const body = bodyOf(left);
    const onPointerDown = vi.fn<() => void>();
    body.addEventListener('pointerdown', onPointerDown);
    const from = centerOf(body);
    const before = cardElement(left).getBoundingClientRect().left;
    modifierDrag(body, from, [{ at: { x: from.x + 150, y: from.y + 80 }, over: window }]);
    releasePointer({ x: from.x + 150, y: from.y + 80 });
    expect(cardElement(left).getBoundingClientRect().left).toBeCloseTo(before + 150, 0);
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
    expect(onPointerDown).not.toHaveBeenCalled();
  });

  test('⌘ 从空白处拖、指针滑过别的卡的卡身和标题栏：一下手势从头到尾都是平移，不停', async () => {
    const { runtime, left, right } = await renderTwoCards();
    const area = canvasAreaElement().getBoundingClientRect();
    const from = { x: area.left + 600, y: area.top + 400 };
    const leftBefore = cardElement(left).getBoundingClientRect().left;
    const overBody = { x: from.x - 100, y: from.y - 40 };
    const overHeader = { x: from.x - 220, y: from.y - 60 };
    modifierDrag(canvasAreaElement(), from, [
      { at: overBody, over: bodyOf(right) },
      { at: overHeader, over: headerOf(right) },
    ]);
    releasePointer(overHeader);
    expect(cardElement(left).getBoundingClientRect().left).toBeCloseTo(leftBefore - 220, 0);
    expect(cardRectOf(runtime, right)).toEqual(RIGHT_CARD);
  });

  test('镜头飞着的时候按着 ⌘ 拖卡身：飞行停在半路，镜头跟着指针走，之后不再被拉回飞行的终点', async () => {
    const { runtime, left } = await renderTwoCards();
    await placeCard(runtime, FAR_CARD);
    await userEvent.keyboard('{Shift>}{Meta>}[Digit1]{/Meta}{/Shift}');
    await expect.poll(() => cameraOnScreen().zoom).toBeLessThan(1);
    const body = bodyOf(left);
    const from = centerOf(body);
    const atPress = cameraOnScreen();
    modifierDrag(body, from, [{ at: { x: from.x + 100, y: from.y }, over: window }]);
    releasePointer({ x: from.x + 100, y: from.y });
    const panned = cameraOnScreen();
    expect(panned.zoom).toBe(atPress.zoom);
    expect(panned.x).toBeCloseTo(atPress.x - 100 / atPress.zoom, 1);
    await wait(PAST_FLIGHT_MS);
    expect(cameraOnScreen()).toEqual(panned);
  });

  test('⌘ 拖空白处：平移画布，不改选中', async () => {
    const { runtime, left } = await renderTwoCards();
    firePointer('pointerdown', bodyOf(left), centerOf(bodyOf(left)));
    releasePointer(centerOf(bodyOf(left)));
    await expect.element(cardElement(left)).toHaveAttribute('data-focused', 'true');
    const area = canvasAreaElement().getBoundingClientRect();
    const from = { x: area.left + 600, y: area.top + 400 };
    modifierDrag(canvasAreaElement(), from, [
      { at: { x: from.x - 100, y: from.y - 40 }, over: window },
    ]);
    releasePointer({ x: from.x - 100, y: from.y - 40 });
    await expect.poll(() => cardElement(left).getBoundingClientRect().left).toBeLessThan(area.left);
    expect(cardElement(left).getAttribute('data-focused')).toBe('true');
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
  });

  test('⌘ 点卡里不拖：点击照常给卡里（⌘ 点多选、新开照旧），这张卡选中，画布和卡都不动', async () => {
    const { runtime, left } = await renderTwoCards();
    const body = bodyOf(left);
    const onClick = vi.fn<() => void>();
    body.addEventListener('click', onClick);
    const at = centerOf(body);
    const before = cardElement(left).getBoundingClientRect().left;
    firePointer('pointerdown', body, { ...at, isModifierHeld: true });
    firePointer('pointerup', window, { ...at, isModifierHeld: true });
    body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true }));
    expect(onClick).toHaveBeenCalledOnce();
    await expect.element(cardElement(left)).toHaveAttribute('data-focused', 'true');
    expect(cardElement(left).getBoundingClientRect().left).toBe(before);
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
  });

  test('按着 ⌘ 才按下标题栏开拖：挪的是卡，不平移画布', async () => {
    const { runtime, left } = await renderTwoCards();
    const header = headerOf(left).getBoundingClientRect();
    const from = { x: header.left + 8, y: header.top + header.height / 2 };
    const to = { x: from.x + 40, y: from.y + 300 };
    modifierDrag(headerOf(left), from, [{ at: to, over: window }]);
    releasePointer(to);
    await expect.poll(() => cardRectOf(runtime, left).y).toBeCloseTo(LEFT_CARD.y + 300, 0);
    expect(cardRectOf(runtime, left).x).toBeCloseTo(LEFT_CARD.x + 40, 0);
  });

  test('别的系统上主修饰键是 Ctrl：Ctrl 拖卡身平移画布；Windows 键（metaKey）拖卡身不平移', async () => {
    const { runtime } = await renderWorkbench({ keyboard: { platform: 'other', overrides: {} } });
    const left = await placeCard(runtime, LEFT_CARD);
    const body = bodyOf(left);
    const from = centerOf(body);
    const to = { x: from.x + 150, y: from.y + 80 };
    const before = cardElement(left).getBoundingClientRect().left;
    firePointer('pointerdown', body, { ...from, isModifierHeld: true });
    firePointer('pointermove', window, { ...to, isModifierHeld: true });
    releasePointer(to);
    expect(cardElement(left).getBoundingClientRect().left).toBe(before);
    firePointer('pointerdown', body, { ...from, isControlHeld: true });
    firePointer('pointermove', window, {
      x: from.x,
      y: from.y + PAST_THRESHOLD_PX,
      isControlHeld: true,
    });
    firePointer('pointermove', window, { ...to, isControlHeld: true });
    releasePointer(to);
    expect(cardElement(left).getBoundingClientRect().left).toBeCloseTo(before + 150, 0);
    expect(cameraOnScreen().x).toBeCloseTo(-150, 0);
    expect(cardRectOf(runtime, left)).toEqual(LEFT_CARD);
  });

  test('⌃ 交还系统：按下照常给卡里，外壳不拦；⌃ 拖卡身不挪卡、不平移', async () => {
    const { runtime, left } = await renderTwoCards();
    const body = bodyOf(left);
    const onPointerDown = vi.fn<() => void>();
    body.addEventListener('pointerdown', onPointerDown);
    const from = centerOf(body);
    const before = cardElement(left).getBoundingClientRect().left;
    firePointer('pointerdown', body, { ...from, isControlHeld: true });
    firePointer('pointermove', window, { x: from.x + 150, y: from.y + 80, isControlHeld: true });
    releasePointer({ x: from.x + 150, y: from.y + 80 });
    expect(onPointerDown).toHaveBeenCalledOnce();
    expect(cardElement(left).getBoundingClientRect().left).toBe(before);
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
