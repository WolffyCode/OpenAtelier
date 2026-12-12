import '@openatelier/ui/theme.css';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { overlaysContract } from '@openatelier/ui';
import { activeCanvasOf, canvasArea, placeCard, renderWorkbench } from '../testing.tsx';

const island = page.getByRole('toolbar', { name: '浮岛' });
const gear = island.getByRole('button', { name: '设置' });
const panelLocator = page.getByRole('dialog', { name: '设置' });
const dot = page.getByRole('button', { name: /浮层藏起来了/ });
const HIDE_OVERLAYS = '{Meta>}{Backslash}{/Meta}';
const OPEN_SETTINGS = '{Meta>},{/Meta}';
// 设置界面重新设计第 3.1、3.7 节：最大 1080 × 860、离窗口四边至少 56（窗口小于 760 × 560 时 12）；长出来 420、缩回去 260
const MAX_WIDTH = 1080;
const MAX_HEIGHT = 860;
const WINDOW_GAP = 56;
const SMALL_WINDOW_GAP = 12;
const ISLAND_PANEL_GAP = 8;
const OPEN_MS = 420;
const CLOSE_MS = 260;
const HALF = 2;
const GROW_FROM = 'scale(0.42)';
const ORIGIN_PATTERN = /^(-?[\d.]+)px (-?[\d.]+)px$/;

afterEach(() => {
  vi.restoreAllMocks();
});

function panelElement(): HTMLElement {
  const panel = panelLocator.element();
  if (!(panel instanceof HTMLElement)) {
    throw new Error('找不到设置面板');
  }
  return panel;
}

function scrimElement(): HTMLElement {
  const scrim = panelElement().parentElement;
  if (scrim === null) {
    throw new Error('找不到压暗层');
  }
  return scrim;
}

/** 等面板长完或缩完：量出来的大小、位置才不是半路上的。 */
async function motionSettled(): Promise<void> {
  const animations = panelElement().getAnimations();
  await Promise.all(animations.map((animation) => animation.finished));
}

async function openPanel(): Promise<void> {
  await userEvent.click(gear);
  await expect.element(panelLocator).toBeVisible();
}

function centerOf(element: Element): { readonly x: number; readonly y: number } {
  const box = element.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/** 面板放大缩小的原点换回视口坐标。 */
function growOriginOnScreen(): { readonly x: number; readonly y: number } {
  const panel = panelElement();
  const match = ORIGIN_PATTERN.exec(panel.style.transformOrigin);
  if (match === null) {
    throw new Error(`面板的原点不是像素：${panel.style.transformOrigin}`);
  }
  const box = panel.getBoundingClientRect();
  return { x: box.left + Number(match[1]), y: box.top + Number(match[2]) };
}

function keyframesOf(animation: Animation | undefined): ComputedKeyframe[] {
  const effect = animation?.effect;
  if (!(effect instanceof KeyframeEffect)) {
    throw new Error('面板没在播动画');
  }
  return effect.getKeyframes();
}

describe('设置面板的容器（需求 0219）', () => {
  test('浮在压暗的画布上：画布还挂着但 inert，点暗处关；缩回去播完才拿掉，画布回来能点；弹层服务报的「盖着」跟 inert 一致（需求 0281）', async () => {
    const { runtime } = await renderWorkbench();
    const overlays = runtime.shellServices.kernelFacade(overlaysContract);
    const coveredChanges = vi.fn<() => void>();
    overlays.subscribeCovered(coveredChanges);
    expect(overlays.isCanvasCovered()).toBe(false);
    await openPanel();
    expect(canvasArea().closest('[inert]')).not.toBeNull();
    expect(overlays.isCanvasCovered()).toBe(true);
    expect(panelElement().getAttribute('aria-modal')).toBe('true');

    scrimElement().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(runtime.settings.getState().isOpen).toBe(false);
    // 刚关时还在缩回去，还算盖着
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(overlays.isCanvasCovered()).toBe(true);
    await expect.element(panelLocator).not.toBeInTheDocument();
    expect(canvasArea().closest('[inert]')).toBeNull();
    expect(overlays.isCanvasCovered()).toBe(false);
    // 只在盖没盖着变了时通知：盖上、揭开各一次
    expect(coveredChanges).toHaveBeenCalledTimes(2);
  });

  test('在面板里按下不关', async () => {
    const { runtime } = await renderWorkbench();
    await openPanel();
    panelElement().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(runtime.settings.getState().isOpen).toBe(true);
  });

  test('齿轮、⌘, 再按一次、第一层的 Esc 都关', async () => {
    const { runtime } = await renderWorkbench();
    await openPanel();
    await userEvent.click(gear);
    expect(runtime.settings.getState().isOpen).toBe(false);
    await expect.element(panelLocator).not.toBeInTheDocument();

    await userEvent.keyboard(OPEN_SETTINGS);
    await expect.element(panelLocator).toBeVisible();
    await userEvent.keyboard(OPEN_SETTINGS);
    expect(runtime.settings.getState().isOpen).toBe(false);
    await expect.element(panelLocator).not.toBeInTheDocument();

    await openPanel();
    await userEvent.keyboard('{Escape}');
    expect(runtime.settings.getState().isOpen).toBe(false);
  });

  test('从齿轮长出来（420 毫秒，从 0.42 倍），缩回齿轮里（260 毫秒）', async () => {
    // 测的就是长出来的动画：不按「减少动态效果」来（测试帮手默认按）
    const { runtime } = await renderWorkbench({ motion: 'full' });
    await openPanel();
    const opening = panelElement().getAnimations()[0];
    expect(opening?.effect?.getTiming().duration).toBe(OPEN_MS);
    expect(keyframesOf(opening)[0]?.['transform']).toBe(GROW_FROM);
    await motionSettled();
    const origin = growOriginOnScreen();
    const gearCenter = centerOf(gear.element());
    expect(origin.x).toBeCloseTo(gearCenter.x, 0);
    expect(origin.y).toBeCloseTo(gearCenter.y, 0);

    runtime.settings.close();
    await expect
      .poll(() => panelElement().getAnimations()[0]?.effect?.getTiming().duration)
      .toBe(CLOSE_MS);
    const closing = keyframesOf(panelElement().getAnimations()[0]);
    expect(closing.at(-1)?.['transform']).toBe(GROW_FROM);
  });

  test('缩回途中又打开：从此刻的样子接着长，不先跳回 0.42 倍', async () => {
    // 测的是缩放的那段动画：单测默认减少动态效果（需求 0218），这里要开着
    const { runtime } = await renderWorkbench({ motion: 'full' });
    await openPanel();
    await motionSettled();
    runtime.settings.close();
    await expect
      .poll(() => panelElement().getAnimations()[0]?.effect?.getTiming().duration)
      .toBe(CLOSE_MS);
    const closing = panelElement().getAnimations()[0];
    closing?.pause();
    if (closing !== undefined) {
      closing.currentTime = CLOSE_MS / HALF;
    }
    const midway = getComputedStyle(panelElement()).transform;
    expect(midway).not.toBe('none');

    runtime.settings.toggle();
    await expect
      .poll(() => panelElement().getAnimations()[0]?.effect?.getTiming().duration)
      .toBe(OPEN_MS);
    const reopening = panelElement().getAnimations()[0];
    expect(keyframesOf(reopening)[0]?.['transform']).toBe(midway);
    // 接着长的头一帧跟停下时一样大：没有先跳回去
    reopening?.pause();
    if (reopening !== undefined) {
      reopening.currentTime = 0;
    }
    expect(getComputedStyle(panelElement()).transform).toBe(midway);
  });

  test('浮岛收成圆点时从圆点长出来', async () => {
    const { runtime } = await renderWorkbench();
    await userEvent.keyboard(HIDE_OVERLAYS);
    await expect.element(dot).toBeVisible();
    const dotCenter = centerOf(dot.element());
    runtime.settings.toggle();
    await expect.element(panelLocator).toBeVisible();
    await motionSettled();
    const origin = growOriginOnScreen();
    expect(origin.x).toBeCloseTo(dotCenter.x, 0);
    expect(origin.y).toBeCloseTo(dotCenter.y, 0);
  });

  test('减少动态效果时只淡入淡出，不缩放', async () => {
    // 测试帮手默认就按「减少动态效果」来
    await renderWorkbench();
    await openPanel();
    const frames = keyframesOf(panelElement().getAnimations()[0]);
    expect(frames.map((frame) => frame['transform'])).toEqual([undefined, undefined]);
    expect(frames.map((frame) => frame.opacity)).toEqual(['0', '1']);
  });

  test('打开时焦点进面板；第一层按 Esc 只关设置，放大的卡不跟着还原', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, { x: 60, y: 60, w: 300, h: 200 });
    await activeCanvasOf(runtime).dispatch('maximizeCard', { cardId });
    await expect.poll(() => activeCanvasOf(runtime).getState().maximizedCardId).toBe(cardId);
    await openPanel();
    expect(panelElement().contains(document.activeElement)).toBe(true);
    await userEvent.keyboard('{Escape}');
    await expect.element(panelLocator).not.toBeInTheDocument();
    expect(activeCanvasOf(runtime).getState().maximizedCardId).toBe(cardId);
  });
});

describe('设置面板多大（需求 0219）', () => {
  test('大窗口里最大 1080 × 860，居中', async () => {
    await renderWorkbench();
    await page.viewport(1400, 1100);
    await openPanel();
    await motionSettled();
    const box = panelElement().getBoundingClientRect();
    expect(box.width).toBe(MAX_WIDTH);
    expect(box.height).toBe(MAX_HEIGHT);
    expect(box.left).toBeCloseTo(window.innerWidth - box.right, 0);
    expect(box.top).toBeCloseTo(window.innerHeight - box.bottom, 0);
  });

  test('窗口放不下时离四边 56', async () => {
    await renderWorkbench();
    await page.viewport(1000, 700);
    await openPanel();
    await motionSettled();
    const box = panelElement().getBoundingClientRect();
    expect(box.left).toBe(WINDOW_GAP);
    expect(window.innerWidth - box.right).toBe(WINDOW_GAP);
    expect(box.top).toBe(WINDOW_GAP);
    expect(window.innerHeight - box.bottom).toBe(WINDOW_GAP);
  });

  test('窗口小于 760 × 560 时离边 12；浮岛停的下边让开到浮岛上沿再隔 8', async () => {
    await renderWorkbench();
    await page.viewport(700, 520);
    await openPanel();
    await motionSettled();
    const box = panelElement().getBoundingClientRect();
    const islandTop = island.element().getBoundingClientRect().top;
    expect(box.left).toBe(SMALL_WINDOW_GAP);
    expect(window.innerWidth - box.right).toBe(SMALL_WINDOW_GAP);
    expect(box.top).toBe(SMALL_WINDOW_GAP);
    expect(box.bottom).toBeCloseTo(islandTop - ISLAND_PANEL_GAP, 0);
  });
});
