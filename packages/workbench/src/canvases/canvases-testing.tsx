import type { WorkbenchRuntime } from '@openatelier/client-core';
import type { CanvasId } from '@openatelier/sdk';
import { expect } from 'vitest';
import { page, userEvent, type Locator } from 'vitest/browser';
import { renderWorkbench } from '../testing.tsx';

// 只给画布列表这几份测试用（需求 0196）

/** 浮岛。 */
export const island = page.getByRole('toolbar', { name: '浮岛' });
/** 浮岛上的画布按钮：写着当前画布的名字，点开画布列表。 */
export const islandCanvasButton = island.getByRole('button', { name: '画布列表' });
/** 从浮岛弹出的画布列表。 */
export const canvasList = page.getByRole('dialog', { name: '画布列表' });

/** 渲染整个工作台（浮岛、画布、菜单和提示）；这条测试结束时自己卸掉。`options` 照传给 {@link renderWorkbench}。 */
export async function renderCanvases(
  options?: Parameters<typeof renderWorkbench>[0],
): Promise<WorkbenchRuntime> {
  const { runtime } = await renderWorkbench(options);
  return runtime;
}

/** 等这个元素上的动画（从浮岛长出来）都播完，再量它的位置。 */
export async function settled(element: Element): Promise<void> {
  await Promise.all(element.getAnimations().map((animation) => animation.finished));
}

/** 点浮岛的画布按钮打开画布列表，等它长出来。 */
export async function openCanvasList(): Promise<void> {
  await userEvent.click(islandCanvasButton);
  await expect.element(canvasList).toBeVisible();
  await settled(canvasList.element());
}

/** 画布列表里的一行（点它切过去）：按画布名字找。 */
export function canvasRow(name: string): Locator {
  return canvasList.getByRole('button', { name, exact: true });
}

/** 画布列表里一行的整行（右键、拖动时变淡的是它）。 */
export function canvasRowElement(name: string): HTMLElement {
  const row = canvasRow(name).element().parentElement;
  if (row === null) {
    throw new Error(`画布列表里没有「${name}」那一行`);
  }
  return row;
}

/** 按画布列表里的顺序列出画布的名字。 */
export function canvasNamesOf(runtime: WorkbenchRuntime): string[] {
  return runtime.canvasList.getState().canvases.map((canvas) => canvas.name);
}

/** 当前画布的名字。 */
export function activeCanvasNameOf(runtime: WorkbenchRuntime): string | undefined {
  const { canvases, activeCanvasId } = runtime.canvasList.getState();
  return canvases.find((canvas) => canvas.id === activeCanvasId)?.name;
}

/** 直接经模型加一张画布，模型会切到它；返回它的 id。 */
export async function addCanvas(
  runtime: WorkbenchRuntime,
  look: { readonly name: string; readonly icon?: string },
): Promise<CanvasId> {
  const { canvasId } = await runtime.canvasList.dispatch('createCanvas', {
    name: look.name,
    icon: look.icon ?? 'code',
  });
  return canvasId;
}
