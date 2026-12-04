import type { WorkbenchRuntime } from '@openatelier/client-core';
import type { CanvasId } from '@openatelier/sdk';
import { onTestFinished } from 'vitest';
import { page, type Locator } from 'vitest/browser';
import { OverlayLayer } from '../overlay/overlay-layer.tsx';
import { renderInWorkbench } from '../testing.tsx';
import { Rail } from './rail.tsx';

// 只给图标栏自己的测试用

// 跟工作台里一样：图标栏那一列 52 像素宽（图标栏自己 44 像素，左边留 8 像素的空白）；
// 不限宽的话图标会居中在整个页面宽度里
const RAIL_COLUMN_PX = 52;
const RAIL_COLUMN = { width: RAIL_COLUMN_PX };

/** 渲染图标栏和浮层（菜单、确认框、提示）；这条测试结束时卸掉界面、关掉运行时。 */
export async function renderRail(): Promise<WorkbenchRuntime> {
  const { runtime, unmount } = await renderInWorkbench(
    <>
      <div style={RAIL_COLUMN}>
        <Rail />
      </div>
      <OverlayLayer />
    </>,
  );
  onTestFinished(async () => {
    await unmount();
    await runtime.dispose();
  });
  return runtime;
}

/** 按图标栏里的顺序列出画布的名字。 */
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

/** 图标栏里的一个按钮：画布图标按画布名字找，「+」按「新建画布」找。 */
export function railButton(name: string): Locator {
  return page.getByRole('navigation').getByRole('button', { name, exact: true });
}
