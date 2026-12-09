import '@openatelier/ui/theme.css';
import {
  canvasViewOf,
  minimapProjectionOf,
  minimapRectOf,
  type WorkbenchRuntime,
  type WorldRect,
} from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { pressAndDrag, releasePointer } from '../pointer-testing.ts';
import {
  activeCanvasOf,
  cameraOnScreen,
  canvasArea,
  cardElement,
  placeCard,
  renderWorkbench,
} from '../testing.tsx';

const NEAR = { x: 12, y: 12, w: 228, h: 308 };
const FAR = { x: 4000, y: 2000, w: 400, h: 300 };
const MINIMAP_SIZE = { width: 212, height: 132 };
const minimapToggle = page.getByRole('button', { name: '小地图' });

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

function centerOf(rect: WorldRect): { x: number; y: number } {
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
}

describe('小地图（需求 0191）', () => {
  test('有卡就画在画布区右下角；状态栏的开关能关上、再打开；没有卡时不画', async () => {
    const { runtime } = await renderWorkbench();
    expect(minimapElement()).toBeNull();
    await placeCard(runtime, NEAR);
    await expect.poll(minimapElement).not.toBeNull();
    const area = canvasArea().getBoundingClientRect();
    const box = minimapElement()?.getBoundingClientRect();
    expect(box?.right).toBeLessThanOrEqual(area.right);
    expect(box?.bottom).toBeLessThanOrEqual(area.bottom);
    // 刚出来时在长出来的动画里，量的是排版宽度
    expect(minimapElement()?.offsetWidth).toBe(MINIMAP_SIZE.width);
    await expect.element(minimapToggle).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(minimapToggle);
    expect(minimapElement()).toBeNull();
    await userEvent.click(minimapToggle);
    await expect.poll(minimapElement).not.toBeNull();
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
});
