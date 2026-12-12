import { avoidContract, type PixelRect } from '@openatelier/sdk';
import '@openatelier/ui/theme.css';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, onTestFinished, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { overlaysContract, useAvoid } from '@openatelier/ui';
import { renderInWorkbench, renderWorkbench, shellPrefKey } from '../testing.tsx';
import { useShellService } from '../shell-service.ts';
import { useStore } from 'zustand';
import { useSettingsUiStore } from '../settings/settings-ui-store.ts';
import { OverlayLayer } from '../overlay/overlay-layer.tsx';
import { Island } from './island.tsx';

const PLACEMENT_KEY = shellPrefKey('island-placement');
const LAYER_STYLE = { position: 'relative', width: 800, height: 500, display: 'grid' } as const;
const HIDE_OVERLAYS = '{Meta>}{Backslash}{/Meta}';
// 圆点 30 见方（island.module.css）
const DOT_SIZE = 30;
const HALF = 2;
// 原来按固定宽度算的底部提示那一块，每边离正中 240：现在只看提示真占的宽度
const BOTTOM_BAND_HALF_WIDTH = 240;
const islandBar = page.getByRole('toolbar', { name: '浮岛' });

afterEach(() => {
  localStorage.removeItem(PLACEMENT_KEY);
});

/** 把浮岛登记给内核的两个框写在页面上，测试从这里读。 */
function BoxesProbe(): ReactNode {
  const island = useAvoid(useShellService(avoidContract), (area) => area.box);
  const origin = useStore(useSettingsUiStore(), (state) => state.anchor);
  return <output data-island-box={JSON.stringify(island)} data-origin={JSON.stringify(origin)} />;
}

function probed(name: 'data-island-box' | 'data-origin'): PixelRect | null {
  const text = document.querySelector('output')?.getAttribute(name) ?? 'null';
  const value: unknown = JSON.parse(text);
  if (value === null || typeof value !== 'object') {
    return null;
  }
  const numberAt = (key: string): number => Number(Reflect.get(value, key));
  return {
    x: numberAt('x'),
    y: numberAt('y'),
    width: numberAt('width'),
    height: numberAt('height'),
  };
}

/** 底部提示那一列。 */
function toasts(): Element | null {
  return document.querySelector('[role="status"][data-edge]');
}

function screenBoxOf(selector: string): PixelRect {
  const element = document.querySelector(selector);
  if (element === null) {
    throw new Error(`找不到 ${selector}`);
  }
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height };
}

function expectBoxNear(actual: PixelRect | null, expected: PixelRect): void {
  expect(actual).not.toBeNull();
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    expect(actual?.[key]).toBeCloseTo(expected[key], 0);
  }
}

async function renderIslandWithProbe(): Promise<void> {
  const { runtime, unmount } = await renderInWorkbench(
    <div style={LAYER_STYLE}>
      <Island slotRef={() => undefined} />
      <BoxesProbe />
    </div>,
  );
  onTestFinished(async () => {
    await unmount();
    await runtime.dispose();
  });
}

describe('浮岛登记给内核的两个框（需求 0196）', () => {
  test('设置入口的框是齿轮在屏幕上的框，浮层的框是浮岛的框；收成圆点时两个都是圆点的框', async () => {
    await renderIslandWithProbe();
    await expect.poll(() => probed('data-origin')).not.toBeNull();
    expectBoxNear(probed('data-origin'), screenBoxOf('[data-island-gear]'));
    expectBoxNear(probed('data-island-box'), screenBoxOf('[data-island-edge]'));
    await userEvent.click(page.getByRole('button', { name: '画布列表' }));
    await userEvent.keyboard(HIDE_OVERLAYS);
    // 圆点从浮岛里长出来（缩放过渡），停稳了再量
    await expect.poll(() => screenBoxOf('[data-island-dot]').width).toBe(DOT_SIZE);
    const dot = screenBoxOf('[data-island-dot]');
    expectBoxNear(probed('data-origin'), dot);
    expectBoxNear(probed('data-island-box'), dot);
  });
});

/** 元素的 z-index；元素不在时是 NaN。 */
function zIndexOf(element: Element | null | undefined): number {
  if (element === null || element === undefined) {
    return Number.NaN;
  }
  return Number(getComputedStyle(element).zIndex);
}

describe('层级（需求 0196，跟设置部门约定的三段）', () => {
  test('浮岛在整窗弹层之上、在确认框和提示之下', async () => {
    const { runtime } = await renderWorkbench();
    await runtime.canvasList.dispatch('createCanvas', { name: '设计', icon: 'code' });
    await userEvent.click(page.getByRole('button', { name: '画布列表' }));
    await userEvent.click(
      page.getByRole('dialog', { name: '画布列表' }).getByRole('button', { name: '设计' }),
      { button: 'right' },
    );
    await userEvent.click(page.getByRole('menuitem', { name: /^删除画布/ }));
    await expect.element(page.getByText('删除了画布「设计」')).toBeVisible();
    const islandLayer = document.querySelector('[data-island-edge]')?.parentElement;
    const overlayLayer = toasts()?.parentElement;
    const rootStyle = getComputedStyle(
      document.querySelector('[data-island-edge]') ?? document.body,
    );
    expect(zIndexOf(islandLayer)).toBe(Number(rootStyle.getPropertyValue('--oa-z-island')));
    expect(Number(rootStyle.getPropertyValue('--oa-z-overlay'))).toBeLessThan(
      zIndexOf(islandLayer),
    );
    expect(zIndexOf(overlayLayer)).toBeGreaterThan(zIndexOf(islandLayer));
  });
});

describe('底部提示让开浮岛（需求 0196，设计第 10.5 节第 15 条）', () => {
  test('浮岛停在下边正中时提示挪到上边正中；在右下角时提示照旧在底部', async () => {
    localStorage.setItem(PLACEMENT_KEY, JSON.stringify({ edge: 'bottom', ratio: 0.5 }));
    const { runtime } = await renderWorkbench();
    await runtime.canvasList.dispatch('createCanvas', { name: '设计', icon: 'code' });
    await userEvent.click(page.getByRole('button', { name: '画布列表' }));
    await userEvent.click(
      page.getByRole('dialog', { name: '画布列表' }).getByRole('button', { name: '设计' }),
      { button: 'right' },
    );
    await userEvent.click(page.getByRole('menuitem', { name: /^删除画布/ }));
    await expect.element(page.getByText('删除了画布「设计」')).toBeVisible();
    expect(toasts()?.getAttribute('data-edge')).toBe('top');
    expect(toasts()?.getBoundingClientRect().top).toBeLessThan(window.innerHeight / HALF);
  });

  test('窄窗口里浮岛停在右下角、伸进了正中附近：提示短、跟浮岛不重叠，就照旧在底部正中', async () => {
    const { runtime } = await renderWorkbench();
    // 测试默认的窗口只有一千来宽：浮岛（有找卡片、小地图开关）停在右下角已经伸过正中往右 240 那条线
    await expect
      .poll(() => islandBar.element().getBoundingClientRect().left)
      .toBeLessThan(window.innerWidth / HALF + BOTTOM_BAND_HALF_WIDTH);
    await runtime.canvasList.dispatch('createCanvas', { name: '设计', icon: 'code' });
    await userEvent.click(page.getByRole('button', { name: '画布列表' }));
    await userEvent.click(
      page.getByRole('dialog', { name: '画布列表' }).getByRole('button', { name: '设计' }),
      { button: 'right' },
    );
    await userEvent.click(page.getByRole('menuitem', { name: /^删除画布/ }));
    await expect.element(page.getByText('删除了画布「设计」')).toBeVisible();
    expect(toasts()?.getAttribute('data-edge')).toBe('bottom');
    const toastBox = toasts()?.getBoundingClientRect();
    const islandBox = islandBar.element().getBoundingClientRect();
    expect(toastBox?.right).toBeLessThanOrEqual(islandBox.left);
  });
});

describe('提示只读避让区（需求 0264）', () => {
  test('没有谁登记时提示照常在底部；谁登记了下边正中那块就让开它，不认是不是浮岛', async () => {
    const { runtime } = await renderInWorkbench(<OverlayLayer />);
    const overlays = runtime.shellServices.kernelFacade(overlaysContract);
    const avoid = runtime.shellServices.kernelFacade(avoidContract);
    overlays.showToast('第一条');
    await expect.element(page.getByText('第一条')).toBeVisible();
    expect(toasts()?.getAttribute('data-edge')).toBe('bottom');

    // 底部正中一整块，提示在底部时一定压着它
    const width = 400;
    const height = 200;
    const box = {
      x: (window.innerWidth - width) / HALF,
      y: window.innerHeight - height,
      width,
      height,
    };
    avoid.report({ box, edge: 'bottom' });
    overlays.showToast('第二条');
    await expect.poll(() => toasts()?.getAttribute('data-edge')).toBe('top');
  });
});
