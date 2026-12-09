import type { WorkbenchRuntime } from '@openatelier/client-core';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { centerOf, firePointer, pressAndDrag, type Point } from '../pointer-testing.ts';
import { activeCanvasIdOf } from '../testing.tsx';
import styles from './canvas-list.module.css';
import {
  activeCanvasNameOf,
  addCanvas,
  canvasList,
  canvasNamesOf,
  canvasRow,
  canvasRowElement,
  openCanvasList,
  renderCanvases,
} from './canvases-testing.tsx';

function insertLine(): Element | null {
  return document.querySelector(`.${styles.insertLine}`);
}

function opacityOf(canvasName: string): string {
  return getComputedStyle(canvasRowElement(canvasName)).opacity;
}

function rowBox(canvasName: string): DOMRect {
  return canvasRowElement(canvasName).getBoundingClientRect();
}

/** 三张画布 A、B、C，当前是 C；画布列表开着。 */
async function renderThreeCanvases(): Promise<WorkbenchRuntime> {
  const runtime = await renderCanvases();
  await runtime.canvasList.dispatch('renameCanvas', {
    canvasId: activeCanvasIdOf(runtime),
    name: 'A',
  });
  await addCanvas(runtime, { name: 'B' });
  await addCanvas(runtime, { name: 'C' });
  await openCanvasList();
  await expect.element(canvasRow('C')).toBeInTheDocument();
  return runtime;
}

/** 按住一行，拖到 `to`，还不松手。 */
async function dragRowTo(canvasName: string, to: Point): Promise<void> {
  const row = canvasRow(canvasName).element();
  pressAndDrag(row, centerOf(row), to);
  await expect.poll(insertLine).not.toBeNull();
}

describe('在画布列表里上下拖排顺序（需求 0196）', () => {
  test('拖动中被拖的那行变淡、落点处画一条插入横线；松手后排到落点，列表还开着', async () => {
    const runtime = await renderThreeCanvases();
    const lastBox = rowBox('C');
    const dispatch = vi.spyOn(runtime.canvasList, 'dispatch');
    await dragRowTo('A', { x: lastBox.left + 5, y: lastBox.bottom - 2 });
    await expect.poll(() => opacityOf('A')).toBe('0.4');
    expect(opacityOf('B')).toBe('1');
    expect(insertLine()?.getBoundingClientRect().top).toBeCloseTo(lastBox.bottom + 1, 0);
    firePointer('pointerup', window, { x: lastBox.left + 5, y: lastBox.bottom - 2 });
    await expect.poll(() => canvasNamesOf(runtime)).toEqual(['B', 'C', 'A']);
    const canvasA = runtime.canvasList.getState().canvases[2];
    expect(dispatch.mock.calls).toEqual([['moveCanvas', { canvasId: canvasA?.id, index: 2 }]]);
    await expect.poll(insertLine).toBeNull();
    expect(opacityOf('A')).toBe('1');
    await expect.element(canvasList).toBeVisible();
  });

  test('拖到最上面：插入线画在第一行上沿，松手后排到第一个', async () => {
    const runtime = await renderThreeCanvases();
    const firstBox = rowBox('A');
    await dragRowTo('C', { x: firstBox.left + 5, y: firstBox.top + 2 });
    expect(insertLine()?.getBoundingClientRect().top).toBeCloseTo(firstBox.top - 1, 0);
    firePointer('pointerup', window, { x: firstBox.left + 5, y: firstBox.top + 2 });
    await expect.poll(() => canvasNamesOf(runtime)).toEqual(['C', 'A', 'B']);
  });

  test('松手的位置就是原来的位置：不发命令', async () => {
    const runtime = await renderThreeCanvases();
    const dispatch = vi.spyOn(runtime.canvasList, 'dispatch');
    const middle = centerOf(canvasRow('B').element());
    await dragRowTo('B', { x: middle.x, y: middle.y + 8 });
    firePointer('pointerup', window, middle);
    await expect.poll(insertLine).toBeNull();
    expect(dispatch).not.toHaveBeenCalled();
    expect(canvasNamesOf(runtime)).toEqual(['A', 'B', 'C']);
  });

  test('拖动中按 Esc 就取消：插入线消失、那行不再变淡，顺序不变，列表还开着', async () => {
    const runtime = await renderThreeCanvases();
    const lastBox = rowBox('C');
    await dragRowTo('A', { x: lastBox.left + 5, y: lastBox.bottom - 2 });
    await userEvent.keyboard('{Escape}');
    await expect.poll(insertLine).toBeNull();
    expect(opacityOf('A')).toBe('1');
    firePointer('pointerup', window, { x: lastBox.left + 5, y: lastBox.bottom - 2 });
    expect(canvasNamesOf(runtime)).toEqual(['A', 'B', 'C']);
    await expect.element(canvasList).toBeVisible();
  });

  test('移动不到 4 像素就松手算一次点击：切到这张画布，顺序不变', async () => {
    const runtime = await renderThreeCanvases();
    const row = canvasRow('A').element();
    const start = centerOf(row);
    firePointer('pointerdown', row, start);
    firePointer('pointermove', window, { x: start.x, y: start.y + 2 });
    firePointer('pointerup', window, { x: start.x, y: start.y + 2 });
    await userEvent.click(row);
    await expect.poll(() => activeCanvasNameOf(runtime)).toBe('A');
    expect(insertLine()).toBeNull();
    expect(canvasNamesOf(runtime)).toEqual(['A', 'B', 'C']);
  });

  test('用真实的鼠标拖到别处松手：顺序改了，当前画布还是原来那张', async () => {
    const runtime = await renderThreeCanvases();
    await userEvent.dragAndDrop(canvasRow('A'), canvasRow('C'), {
      targetPosition: { x: 16, y: 26 },
    });
    await expect.poll(() => canvasNamesOf(runtime)).toEqual(['B', 'C', 'A']);
    expect(activeCanvasNameOf(runtime)).toBe('C');
  });

  test('用真实的鼠标拖动后在原处松手：浏览器补发的那次点击被吞掉，不会切到被拖的画布', async () => {
    const runtime = await renderThreeCanvases();
    // 比拖动先挂上的捕获监听最先收到事件：用它确认浏览器松手后真的补发了一次点击
    const clickTargets: EventTarget[] = [];
    const recordClick = (event: MouseEvent): void => {
      if (event.target !== null) {
        clickTargets.push(event.target);
      }
    };
    window.addEventListener('click', recordClick, { capture: true });
    onTestFinished(() => window.removeEventListener('click', recordClick, { capture: true }));
    await userEvent.dragAndDrop(canvasRow('A'), canvasRow('A'), {
      targetPosition: { x: 16, y: 26 },
    });
    const [clickTarget] = clickTargets;
    expect(clickTargets).toHaveLength(1);
    expect(clickTarget instanceof Node && canvasRow('A').element().contains(clickTarget)).toBe(
      true,
    );
    expect(activeCanvasNameOf(runtime)).toBe('C');
    expect(canvasNamesOf(runtime)).toEqual(['A', 'B', 'C']);
  });
});
