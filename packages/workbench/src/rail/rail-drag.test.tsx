import type { WorkbenchRuntime } from '@openatelier/client-core';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  activeCanvasNameOf,
  addCanvas,
  canvasNamesOf,
  railButton,
  renderRail,
} from './rail-testing.tsx';
import { centerOf, firePointer, pressAndDrag, type Point } from '../pointer-testing.ts';
import styles from './rail.module.css';
import { activeCanvasIdOf } from '../testing.tsx';

function insertLine(): Element | null {
  return page.getByRole('navigation').element().querySelector(`.${styles.insertLine}`);
}

function opacityOf(canvasName: string): string {
  return getComputedStyle(railButton(canvasName).element()).opacity;
}

/** 三张画布 A、B、C，当前是 C。 */
async function renderThreeCanvases(): Promise<WorkbenchRuntime> {
  const runtime = await renderRail();
  await runtime.canvasList.dispatch('renameCanvas', {
    canvasId: activeCanvasIdOf(runtime),
    name: 'A',
  });
  await addCanvas(runtime, { name: 'B' });
  await addCanvas(runtime, { name: 'C' });
  await expect.element(railButton('C')).toBeInTheDocument();
  return runtime;
}

/** 按住画布图标，拖到 `to`，还不松手。 */
async function dragCanvasTo(canvasName: string, to: Point): Promise<void> {
  const button = railButton(canvasName).element();
  pressAndDrag(button, centerOf(button), to);
  await expect.poll(insertLine).not.toBeNull();
}

describe('拖动画布图标调整顺序', () => {
  test('拖动中被拖的图标变淡、落点处画一条插入线；松手后排到落点', async () => {
    const runtime = await renderThreeCanvases();
    const lastBox = railButton('C').element().getBoundingClientRect();
    const dispatch = vi.spyOn(runtime.canvasList, 'dispatch');
    await dragCanvasTo('A', { x: lastBox.left + 5, y: lastBox.bottom - 2 });
    await expect.poll(() => opacityOf('A')).toBe('0.35');
    expect(opacityOf('B')).toBe('1');
    const lineBox = insertLine()?.getBoundingClientRect();
    expect(lineBox?.top).toBeCloseTo(lastBox.bottom + 2, 0);
    firePointer('pointerup', window, { x: lastBox.left + 5, y: lastBox.bottom - 2 });
    await expect.poll(() => canvasNamesOf(runtime)).toEqual(['B', 'C', 'A']);
    const canvasA = runtime.canvasList.getState().canvases[2];
    expect(dispatch.mock.calls).toEqual([['moveCanvas', { canvasId: canvasA?.id, index: 2 }]]);
    await expect.poll(insertLine).toBeNull();
    expect(opacityOf('A')).toBe('1');
    const order = page.getByRole('navigation').getByRole('button').elements();
    expect(order.map((button) => button.getAttribute('aria-label'))).toEqual([
      'B',
      'C',
      'A',
      '新建画布',
      '设置',
    ]);
  });

  test('拖到最上面：插入线画在第一个图标上方，松手后排到第一个', async () => {
    const runtime = await renderThreeCanvases();
    const firstBox = railButton('A').element().getBoundingClientRect();
    await dragCanvasTo('C', { x: firstBox.left + 5, y: firstBox.top + 2 });
    expect(insertLine()?.getBoundingClientRect().top).toBeCloseTo(firstBox.top - 3, 0);
    firePointer('pointerup', window, { x: firstBox.left + 5, y: firstBox.top + 2 });
    await expect.poll(() => canvasNamesOf(runtime)).toEqual(['C', 'A', 'B']);
  });

  test('松手的位置就是原来的位置：不发命令', async () => {
    const runtime = await renderThreeCanvases();
    const dispatch = vi.spyOn(runtime.canvasList, 'dispatch');
    const middle = centerOf(railButton('B').element());
    await dragCanvasTo('B', { x: middle.x, y: middle.y + 8 });
    firePointer('pointerup', window, middle);
    await expect.poll(insertLine).toBeNull();
    expect(dispatch).not.toHaveBeenCalled();
    expect(canvasNamesOf(runtime)).toEqual(['A', 'B', 'C']);
  });

  test('拖动中按 Esc 就取消：插入线消失、图标不再变淡，顺序不变', async () => {
    const runtime = await renderThreeCanvases();
    const lastBox = railButton('C').element().getBoundingClientRect();
    await dragCanvasTo('A', { x: lastBox.left + 5, y: lastBox.bottom - 2 });
    await userEvent.keyboard('{Escape}');
    await expect.poll(insertLine).toBeNull();
    expect(opacityOf('A')).toBe('1');
    firePointer('pointerup', window, { x: lastBox.left + 5, y: lastBox.bottom - 2 });
    expect(canvasNamesOf(runtime)).toEqual(['A', 'B', 'C']);
  });

  test('移动不到 4 像素就松手算一次点击：切到这张画布，顺序不变', async () => {
    const runtime = await renderThreeCanvases();
    const button = railButton('A').element();
    const start = centerOf(button);
    firePointer('pointerdown', button, start);
    firePointer('pointermove', window, { x: start.x, y: start.y + 2 });
    firePointer('pointerup', window, { x: start.x, y: start.y + 2 });
    await userEvent.click(button);
    await expect.poll(() => activeCanvasNameOf(runtime)).toBe('A');
    expect(insertLine()).toBeNull();
    expect(canvasNamesOf(runtime)).toEqual(['A', 'B', 'C']);
  });

  test('用真实的鼠标拖到别处松手：顺序改了，当前画布还是原来那张', async () => {
    const runtime = await renderThreeCanvases();
    await userEvent.dragAndDrop(railButton('A'), railButton('C'), {
      targetPosition: { x: 16, y: 30 },
    });
    await expect.poll(() => canvasNamesOf(runtime)).toEqual(['B', 'C', 'A']);
    expect(activeCanvasNameOf(runtime)).toBe('C');
    await expect.element(railButton('A')).toHaveAttribute('aria-current', 'false');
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
    await userEvent.dragAndDrop(railButton('A'), railButton('A'), {
      targetPosition: { x: 16, y: 30 },
    });
    expect(clickTargets).toEqual([railButton('A').element()]);
    expect(activeCanvasNameOf(runtime)).toBe('C');
    expect(canvasNamesOf(runtime)).toEqual(['A', 'B', 'C']);
  });

  test('拖动中不显示悬停提示', async () => {
    await renderThreeCanvases();
    await userEvent.hover(railButton('B'));
    await expect.element(page.getByRole('tooltip')).toBeInTheDocument();
    const middle = centerOf(railButton('B').element());
    await dragCanvasTo('B', { x: middle.x, y: middle.y + 20 });
    await expect.element(page.getByRole('tooltip')).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
  });
});
