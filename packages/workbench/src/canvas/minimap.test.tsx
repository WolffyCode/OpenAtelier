import '@openatelier/ui/theme.css';
import {
  canvasViewOf,
  minimapProjectionOf,
  minimapRectOf,
  type WorkbenchRuntime,
  type WorldRect,
} from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { pressAndDrag, releasePointer } from '../pointer-testing.ts';
import { registerTestCards, testCounter } from '../test-cards.tsx';
import {
  activeCanvasOf,
  cameraOnScreen,
  canvasArea,
  cardElement,
  cardLocator,
  placeCard,
  provideTestSettings,
  renderWorkbench,
  shellPrefKey,
} from '../testing.tsx';

const NEAR = { x: 12, y: 12, w: 228, h: 308 };
const FAR = { x: 4000, y: 2000, w: 400, h: 300 };
const MINIMAP_SIZE = { width: 212, height: 132 };
const island = page.getByRole('toolbar', { name: '浮岛' });
const minimapToggle = island.getByRole('button', { name: '小地图' });
const SHOWN_KEY = shellPrefKey('minimap-shown');
const PLACEMENT_KEY = shellPrefKey('island-placement');
// 从浮岛长出来的东西离浮岛 6（ui 的 edge-popover.ts 的 POPOVER_GAP）
const POPOVER_GAP = 6;
const HIDE_OVERLAYS = '{Meta>}{Backslash}{/Meta}';
const WIDER_BY = 200;
// 叠着的两张卡：便签（黄）在左上，计数器（蓝）压住它的右下角
const UNDER = { x: 12, y: 12, w: 300, h: 300 };
const OVER = { x: 162, y: 162, w: 300, h: 300 };
const ONLY_UNDER = { x: 50, y: 50 };
const OVERLAP = { x: 237, y: 237 };
const ONLY_OVER = { x: 400, y: 400 };
// 点画布空白处（世界里没有卡的地方）
const EMPTY_SPOT = { x: 700, y: 500 };

afterEach(() => {
  localStorage.removeItem(SHOWN_KEY);
  localStorage.removeItem(PLACEMENT_KEY);
});

function minimapElement(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-minimap]');
}

function requireMinimap(): HTMLElement {
  const minimap = minimapElement();
  if (minimap === null) {
    throw new Error('小地图没画出来');
  }
  return minimap;
}

/** 世界里一点此刻在小地图上的屏幕坐标：按此刻所有卡和眼前那一块算，跟小地图自己的换算一样。 */
function screenOnMinimap(runtime: WorkbenchRuntime, point: { x: number; y: number }) {
  const minimap = requireMinimap();
  const area = canvasArea().getBoundingClientRect();
  const { viewport } = canvasViewOf(cameraOnScreen(), { width: area.width, height: area.height });
  const rects: WorldRect[] = [
    ...activeCanvasOf(runtime)
      .getState()
      .cards.map((card) => card.rect),
    viewport,
  ];
  const projection = minimapProjectionOf(rects, MINIMAP_SIZE);
  const mapped = minimapRectOf(projection, { ...point, w: 0, h: 0 });
  const bounds = minimap.getBoundingClientRect();
  return { x: bounds.left + mapped.x, y: bounds.top + mapped.y };
}

/** 等小地图长出来的动画播完，再量它和浮岛的框。 */
async function settledBoxes(): Promise<{ minimap: DOMRect; island: DOMRect }> {
  await expect.poll(minimapElement).not.toBeNull();
  const minimap = requireMinimap();
  await Promise.all(minimap.getAnimations().map((animation) => animation.finished));
  return {
    minimap: minimap.getBoundingClientRect(),
    island: island.element().getBoundingClientRect(),
  };
}

/** 世界里一点在小地图上那个像素的颜色。 */
function minimapPixelAt(runtime: WorkbenchRuntime, point: { x: number; y: number }): string {
  const canvas = requireMinimap().querySelector('canvas') ?? requireMinimap();
  if (!(canvas instanceof HTMLCanvasElement)) {
    throw new Error('小地图里没有画布');
  }
  const screen = screenOnMinimap(runtime, point);
  const bounds = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio;
  const x = Math.round((screen.x - bounds.left) * ratio);
  const y = Math.round((screen.y - bounds.top) * ratio);
  return String(canvas.getContext('2d')?.getImageData(x, y, 1, 1).data.join(','));
}

/** 下一帧画完。 */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function centerOf(rect: WorldRect): { x: number; y: number } {
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
}

describe('小地图（需求 0191）', () => {
  test('有卡才画；浮岛在下边时从浮岛上面长出来、隔 6、跟浮岛右边对齐，不压住浮岛；浮岛上的开关能关上、再打开', async () => {
    const { runtime } = await renderWorkbench();
    expect(minimapElement()).toBeNull();
    await placeCard(runtime, NEAR);
    const { minimap, island: bar } = await settledBoxes();
    expect(minimap.bottom).toBeCloseTo(bar.top - POPOVER_GAP, 0);
    expect(minimap.right).toBeCloseTo(bar.right, 0);
    expect(minimapElement()?.offsetWidth).toBe(MINIMAP_SIZE.width);
    await expect.element(minimapToggle).toHaveAttribute('aria-pressed', 'true');
    // 关开关：先缩回浮岛里，播完再拿掉
    await userEvent.click(minimapToggle);
    await expect.poll(minimapElement).toBeNull();
    await userEvent.click(minimapToggle);
    await expect.poll(minimapElement).not.toBeNull();
  });

  test('浮岛在上边：小地图从浮岛下面长出来，隔 6', async () => {
    localStorage.setItem(PLACEMENT_KEY, JSON.stringify({ edge: 'top', ratio: 0.5 }));
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, NEAR);
    const { minimap, island: bar } = await settledBoxes();
    expect(minimap.top).toBeCloseTo(bar.bottom + POPOVER_GAP, 0);
  });

  test('跟着浮岛：窗口变宽、浮岛跟着挪到新的右下角，小地图也跟过去', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, NEAR);
    const before = await settledBoxes();
    await page.viewport(window.innerWidth + WIDER_BY, window.innerHeight);
    await expect
      .poll(() => island.element().getBoundingClientRect().right)
      .toBeGreaterThan(before.island.right);
    await expect
      .poll(() => requireMinimap().getBoundingClientRect().right)
      .toBeCloseTo(island.element().getBoundingClientRect().right, 0);
  });

  test('开着设置时不画小地图（设置页四个角不会被它盖住）；关上设置又画出来', async () => {
    const { runtime } = await renderWorkbench();
    const settings = provideTestSettings(runtime);
    await placeCard(runtime, NEAR);
    await expect.poll(minimapElement).not.toBeNull();
    settings.toggle();
    await expect.element(page.getByRole('region', { name: '设置' })).toBeVisible();
    expect(minimapElement()).toBeNull();
    settings.toggle();
    await expect.poll(minimapElement).not.toBeNull();
  });

  test('⌘\\ 把浮岛收成圆点时小地图一起藏起来，再按一次回来', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, NEAR);
    await expect.poll(minimapElement).not.toBeNull();
    await userEvent.keyboard(HIDE_OVERLAYS);
    await expect.poll(minimapElement).toBeNull();
    await userEvent.keyboard(HIDE_OVERLAYS);
    await expect.poll(minimapElement).not.toBeNull();
  });

  test('开关记在这台电脑上：关了记成 false', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, NEAR);
    await userEvent.click(minimapToggle);
    expect(localStorage.getItem(SHOWN_KEY)).toBe('false');
    await userEvent.click(minimapToggle);
    expect(localStorage.getItem(SHOWN_KEY)).toBe('true');
  });

  test('这台电脑上记着关了：打开就不画，开关是关着的', async () => {
    localStorage.setItem(SHOWN_KEY, 'false');
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, NEAR);
    await expect.element(minimapToggle).toHaveAttribute('aria-pressed', 'false');
    expect(minimapElement()).toBeNull();
  });

  test('记的认不出来就当没记过：照样开着', async () => {
    localStorage.setItem(SHOWN_KEY, JSON.stringify('关'));
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, NEAR);
    await expect.poll(minimapElement).not.toBeNull();
    await expect.element(minimapToggle).toHaveAttribute('aria-pressed', 'true');
  });

  test('点小地图上远处那张卡：镜头飞过去、选中它', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, NEAR);
    const far: CardId = await placeCard(runtime, FAR);
    await expect.poll(minimapElement).not.toBeNull();
    const target = screenOnMinimap(runtime, centerOf(FAR));
    const bounds = requireMinimap().getBoundingClientRect();
    await userEvent.click(page.elementLocator(requireMinimap()), {
      position: { x: target.x - bounds.left, y: target.y - bounds.top },
    });
    await expect.poll(() => cameraOnScreen().x, { timeout: 2000 }).toBeGreaterThan(1000);
    await expect.poll(() => cardElement(far).getAttribute('data-focused')).toBe('true');
  });

  test('在小地图上按住拖：眼前那一块的中心跟着指针走，缩放不变', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, NEAR);
    await placeCard(runtime, FAR);
    await expect.poll(minimapElement).not.toBeNull();
    const from = screenOnMinimap(runtime, { x: 2000, y: 1000 });
    const to = { x: from.x + 30, y: from.y + 10 };
    pressAndDrag(requireMinimap(), from, to);
    releasePointer(to);
    const camera = cameraOnScreen();
    expect(camera.zoom).toBe(1);
    // 拖到哪，眼前那一块的中心就在世界里哪一点：右移、下移了
    const area = canvasArea().getBoundingClientRect();
    expect(camera.x + area.width / 2).toBeGreaterThan(2000);
    expect(camera.y + area.height / 2).toBeGreaterThan(1000);
  });

  test('叠着的卡按层序画：上面那张盖住下面那张；把下面那张提到最上面，重叠的地方换成它的颜色', async () => {
    const { runtime } = await renderWorkbench();
    registerTestCards(runtime);
    const under = await placeCard(runtime, UNDER);
    await placeCard(runtime, OVER, testCounter.cardType.id);
    await settledBoxes();
    await expect
      .poll(() => minimapPixelAt(runtime, OVERLAP))
      .toBe(minimapPixelAt(runtime, ONLY_OVER));
    expect(minimapPixelAt(runtime, ONLY_UNDER)).not.toBe(minimapPixelAt(runtime, ONLY_OVER));
    await activeCanvasOf(runtime).dispatch('raiseCard', { cardId: under });
    await expect
      .poll(() => minimapPixelAt(runtime, OVERLAP))
      .toBe(minimapPixelAt(runtime, ONLY_UNDER));
  });

  test('换选中的卡只重画：不重算颜色（不往页面上挂取色的元素）、不重设画布尺寸', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, NEAR);
    await userEvent.click(cardLocator(cardId).getByRole('textbox'));
    await settledBoxes();
    await expect.poll(() => cardElement(cardId).getAttribute('data-focused')).toBe('true');
    const minimap = requireMinimap();
    const canvas = minimap.querySelector('canvas') ?? minimap;
    const probesAdded: Node[] = [];
    const observer = new MutationObserver((records) => {
      probesAdded.push(...records.flatMap((record) => [...record.addedNodes]));
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const widthSetter = vi.fn<(value: number) => void>();
    const ownWidth = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width');
    Object.defineProperty(canvas, 'width', {
      configurable: true,
      get: () => ownWidth?.get?.call(canvas),
      set: (value: number) => {
        widthSetter(value);
        ownWidth?.set?.call(canvas, value);
      },
    });
    const clearRect = vi.spyOn(CanvasRenderingContext2D.prototype, 'clearRect');
    const area = canvasArea().getBoundingClientRect();
    await userEvent.click(page.elementLocator(canvasArea()), {
      position: { x: EMPTY_SPOT.x - area.left, y: EMPTY_SPOT.y - area.top },
    });
    await expect.poll(() => cardElement(cardId).getAttribute('data-focused')).not.toBe('true');
    await nextFrame();
    await nextFrame();
    observer.disconnect();
    expect(clearRect).toHaveBeenCalled();
    clearRect.mockRestore();
    expect(probesAdded.filter((node) => node.nodeName === 'SPAN')).toEqual([]);
    expect(widthSetter).not.toHaveBeenCalled();
  });
});
