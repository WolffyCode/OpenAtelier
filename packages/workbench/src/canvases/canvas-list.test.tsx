import '@openatelier/ui/theme.css';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { canvasArea } from '../testing.tsx';
import {
  activeCanvasNameOf,
  addCanvas,
  canvasList,
  canvasNamesOf,
  canvasRow,
  canvasRowElement,
  island,
  islandCanvasButton,
  openCanvasList,
  renderCanvases,
  settled,
} from './canvases-testing.tsx';

// 当前画布的图标方块是项目蓝 --oa-project #3574f0
const PROJECT_RGB = 'rgb(53, 116, 240)';
// 从浮岛弹出的东西离浮岛 6（ui 的 edge-popover.ts 的 POPOVER_GAP）
const POPOVER_GAP = 6;
const TEN_CANVASES = 10;
const MANY_CANVASES = 30;
// 画布列表的行最多这么高，再多就滚（设计第 10.1 节）
const ROWS_MAX_PX = 420;
const MORE_SELECTOR = 'button[aria-label="改名、换图标、删除"]';

function rowTextOf(name: string): string {
  return canvasRow(name).element().textContent ?? '';
}

function labelsOf(elements: readonly Element[]): (string | null)[] {
  return elements.map((element) => element.getAttribute('aria-label') ?? element.textContent);
}

// 测「从浮岛长出来、缩回去」的动画：不按「减少动态效果」来（测试帮手默认按）
const FULL_MOTION = { motion: 'full' } as const;

describe('浮岛上的画布按钮（需求 0196）', () => {
  test('写着当前画布的图标和名字，图标方块是项目蓝；左边不再有窄条', async () => {
    await renderCanvases();
    await expect.element(islandCanvasButton).toHaveTextContent('画布 1');
    const tile = islandCanvasButton.element().querySelector('[data-current]');
    expect(tile?.getAttribute('data-current')).toBe('true');
    await expect.poll(() => tile && getComputedStyle(tile).backgroundColor).toBe(PROJECT_RGB);
    expect(page.getByRole('navigation', { name: '画布列表' }).elements()).toEqual([]);
    expect(labelsOf(island.getByRole('button').elements())).toEqual([
      '画布列表',
      '找卡片',
      '100%',
      '小地图',
      '设置',
    ]);
  });

  test('点开画布列表：从浮岛往画布里面弹（浮岛在右下就往上、右边跟浮岛对齐），长出来有动画；再点一次收起', async () => {
    await renderCanvases(FULL_MOTION);
    await userEvent.click(islandCanvasButton);
    await expect.element(canvasList).toBeVisible();
    expect(canvasList.element().getAnimations().length).toBeGreaterThan(0);
    await settled(canvasList.element());
    await expect.element(islandCanvasButton).toHaveAttribute('aria-expanded', 'true');
    const listBox = canvasList.element().getBoundingClientRect();
    const islandBox = island.element().getBoundingClientRect();
    expect(listBox.bottom).toBeCloseTo(islandBox.top - POPOVER_GAP, 0);
    expect(listBox.right).toBeCloseTo(islandBox.right, 0);
    await userEvent.click(islandCanvasButton);
    await expect.element(canvasList).not.toBeInTheDocument();
    await expect.element(islandCanvasButton).toHaveAttribute('aria-expanded', 'false');
  });

  test('Esc 收起，收起也有动画、播完才拿掉；点画布空白处也收起', async () => {
    await renderCanvases(FULL_MOTION);
    await openCanvasList();
    const list = canvasList.element();
    await userEvent.keyboard('{Escape}');
    expect(list.isConnected).toBe(true);
    expect(list.getAnimations().length).toBeGreaterThan(0);
    await expect.element(canvasList).not.toBeInTheDocument();
    await openCanvasList();
    await userEvent.click(canvasArea());
    await expect.element(canvasList).not.toBeInTheDocument();
  });
});

describe('画布列表的样子（需求 0196）', () => {
  test('一行写着图标方块、名字、几张卡、切过去的键；当前那张亮底；底下是「新建画布」', async () => {
    await renderCanvases();
    await openCanvasList();
    expect(rowTextOf('画布 1')).toBe('画布 10 张⌘1');
    expect(canvasRowElement('画布 1').getAttribute('data-current')).toBe('true');
    // 行尾的「⋯」平时藏着（悬停那一行才出来），不在无障碍树里
    expect(labelsOf(canvasList.getByRole('button').elements())).toEqual(['画布 1', '新建画布']);
    expect(canvasRowElement('画布 1').querySelector(MORE_SELECTOR)).not.toBeNull();
  });

  test('前八张写 ⌘1…⌘8，九张以上最后一张写 ⌘9；悬停一行时键换成「⋯」', async () => {
    const runtime = await renderCanvases();
    for (let index = 2; index <= TEN_CANVASES; index += 1) {
      await addCanvas(runtime, { name: `画布 ${String(index)}` });
    }
    await openCanvasList();
    expect(rowTextOf('画布 8')).toMatch(/⌘8$/);
    expect(rowTextOf('画布 9')).toMatch(/张$/);
    expect(rowTextOf('画布 10')).toMatch(/⌘9$/);
    const more = canvasRowElement('画布 2').querySelector(MORE_SELECTOR);
    expect(more && getComputedStyle(more).display).toBe('none');
    await userEvent.hover(canvasRow('画布 2'));
    await expect.poll(() => more && getComputedStyle(more).display).toBe('grid');
  });
});

describe('画布多的时候（需求 0196）', () => {
  test('列表最高 420、往下滚；「新建画布」一直在底下', async () => {
    const runtime = await renderCanvases();
    for (let index = 0; index < MANY_CANVASES; index += 1) {
      await addCanvas(runtime, { name: `第 ${String(index)} 张` });
    }
    await openCanvasList();
    const rows = canvasRowElement('画布 1').parentElement;
    if (rows === null) {
      throw new Error('画布列表里没有那几行');
    }
    expect(rows.getBoundingClientRect().height).toBeLessThanOrEqual(ROWS_MAX_PX);
    expect(rows.scrollHeight).toBeGreaterThan(rows.clientHeight);
    const newCanvas = canvasList.getByRole('button', { name: '新建画布' });
    const newCanvasTop = newCanvas.element().getBoundingClientRect().top;
    rows.scrollTop = rows.scrollHeight;
    expect(newCanvas.element().getBoundingClientRect().top).toBe(newCanvasTop);
  });
});

describe('切换画布（需求 0196）', () => {
  test('点另一行切过去、列表收起，浮岛上的名字跟着换', async () => {
    const runtime = await renderCanvases();
    await addCanvas(runtime, { name: '设计' });
    await expect.element(islandCanvasButton).toHaveTextContent('设计');
    await openCanvasList();
    await userEvent.click(canvasRow('画布 1'));
    expect(activeCanvasNameOf(runtime)).toBe('画布 1');
    await expect.element(canvasList).not.toBeInTheDocument();
    await expect.element(islandCanvasButton).toHaveTextContent('画布 1');
  });

  test('点当前那一行不发命令', async () => {
    const runtime = await renderCanvases();
    await openCanvasList();
    const dispatch = vi.spyOn(runtime.canvasList, 'dispatch');
    await userEvent.click(canvasRow('画布 1'));
    expect(dispatch).not.toHaveBeenCalled();
  });

  test('切换失败时在底部提示原因', async () => {
    const runtime = await renderCanvases();
    await addCanvas(runtime, { name: '设计' });
    await openCanvasList();
    vi.spyOn(runtime.canvasList, 'dispatch').mockRejectedValueOnce(new Error('画布坏了'));
    await userEvent.click(canvasRow('画布 1'));
    await expect.element(page.getByRole('status')).toHaveTextContent('操作没成功：画布坏了');
    expect(activeCanvasNameOf(runtime)).toBe('设计');
    expect(canvasNamesOf(runtime)).toEqual(['画布 1', '设计']);
  });

  test('一张画布都没有：浮岛写「没有画布」，点开列表只有「新建画布」', async () => {
    const runtime = await renderCanvases();
    const [only] = runtime.canvasList.getState().canvases;
    if (only === undefined) {
      throw new Error('应该有一张画布');
    }
    await runtime.canvasList.dispatch('deleteCanvas', { canvasId: only.id });
    await expect.element(islandCanvasButton).toHaveTextContent('没有画布');
    await openCanvasList();
    expect(labelsOf(canvasList.getByRole('button').elements())).toEqual(['新建画布']);
  });
});
