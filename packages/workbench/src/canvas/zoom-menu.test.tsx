import '@openatelier/ui/theme.css';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  activeCanvasOf,
  cameraOnScreen,
  canvasArea,
  cardElement,
  cardLocator,
  placeCard,
  renderWorkbench,
} from '../testing.tsx';

const CARD = { x: 40, y: 40, w: 300, h: 240 };
const zoomButton = page.getByRole('button', { name: /^缩放 \d+%$/u });
const zoomMenu = page.getByRole('menu', { name: '缩放' });

/** 画布区正中那一点在世界里是哪儿：按键、菜单的缩放以它为中心。 */
function worldAtAreaCenter(): { x: number; y: number } {
  const area = canvasArea().getBoundingClientRect();
  const camera = cameraOnScreen();
  return {
    x: camera.x + area.width / 2 / camera.zoom,
    y: camera.y + area.height / 2 / camera.zoom,
  };
}

/** 在窗口上发一次按键，返回它有没有被截下。 */
function pressKey(init: KeyboardEventInit): boolean {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    metaKey: true,
    ...init,
  });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

const META_EQUAL = { key: '=', code: 'Equal' };
const META_PLUS = { key: '+', code: 'Equal', shiftKey: true };
const META_MINUS = { key: '-', code: 'Minus' };
const META_ZERO = { key: '0', code: 'Digit0' };

describe('⌘= ⌘- ⌘0 缩放画布（需求 0189）', () => {
  test('⌘= 放大一档、⌘- 缩小一档、⌘0 回 100%：以画布区正中为中心，按键被截下（不整页缩放）', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, CARD);
    const center = worldAtAreaCenter();
    expect(pressKey(META_EQUAL)).toBe(true);
    expect(cameraOnScreen().zoom).toBe(1.25);
    expect(pressKey(META_PLUS)).toBe(true);
    expect(cameraOnScreen().zoom).toBe(1.5);
    expect(worldAtAreaCenter().x).toBeCloseTo(center.x);
    expect(worldAtAreaCenter().y).toBeCloseTo(center.y);
    pressKey(META_ZERO);
    expect(cameraOnScreen().zoom).toBe(1);
    for (const expected of [0.75, 0.5, 0.25, 0.1, 0.1]) {
      expect(pressKey(META_MINUS)).toBe(true);
      expect(cameraOnScreen().zoom).toBe(expected);
    }
    expect(worldAtAreaCenter().x).toBeCloseTo(center.x);
  });

  test('捏合停在两档之间：⌘= 跳到上面最近的那一档', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, CARD);
    await activeCanvasOf(runtime).dispatch('setCamera', {
      camera: { x: 0, y: 0, zoom: 0.6 },
    });
    await expect.poll(() => cameraOnScreen().zoom).toBe(0.6);
    pressKey(META_EQUAL);
    expect(cameraOnScreen().zoom).toBe(0.75);
  });

  test('放大着一张卡时不缩放', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, CARD);
    await activeCanvasOf(runtime).dispatch('maximizeCard', { cardId });
    pressKey(META_EQUAL);
    expect(cameraOnScreen().zoom).toBe(1);
  });
});

describe('状态栏的缩放菜单（需求 0189）', () => {
  test('按钮上写此刻的缩放比例；点开有看全部、对准当前卡、缩放到 100%、放大、缩小，右边写快捷键，下面是整理那三种（需求 0194）；点了照做；没选中卡时对准当前卡点不了', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, CARD);
    await expect.element(zoomButton).toHaveTextContent('缩放 100%');
    await userEvent.click(zoomButton);
    await expect.element(zoomMenu).toBeVisible();
    const rows = zoomMenu
      .getByRole('menuitem')
      .elements()
      .map((item) => item.textContent);
    expect(rows).toEqual([
      '看全部⇧⌘1',
      '对准当前卡⇧⌘2',
      '缩放到 100%⌘0',
      '放大⌘=',
      '缩小⌘-',
      '解开叠住的卡',
      '排成一行',
      '排成网格',
    ]);
    // 没选中卡：对准当前卡点不了
    await expect
      .element(page.getByRole('menuitem', { name: /^对准当前卡/u }))
      .toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(page.getByRole('menuitem', { name: /^缩小/u }));
    expect(cameraOnScreen().zoom).toBe(0.75);
    await expect.element(zoomButton).toHaveTextContent('缩放 75%');
    await userEvent.click(zoomButton);
    await userEvent.click(page.getByRole('menuitem', { name: /^缩放到 100%/u }));
    expect(cameraOnScreen().zoom).toBe(1);
  });
  test('菜单里的对准当前卡：选中的卡回到 100%；看全部：远处的卡也框进眼前（需求 0191）', async () => {
    const { runtime } = await renderWorkbench();
    const near = await placeCard(runtime, CARD);
    await placeCard(runtime, { x: 4000, y: 2000, w: 300, h: 240 });
    // 缩略档里卡的内容不接鼠标：先在 100% 时选中，再缩小
    await userEvent.click(cardLocator(near).getByRole('textbox'));
    await expect.poll(() => cardElement(near).getAttribute('data-focused')).toBe('true');
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: { x: 0, y: 0, zoom: 0.4 } });
    await expect.poll(() => cameraOnScreen().zoom).toBe(0.4);
    await userEvent.click(zoomButton);
    await userEvent.click(page.getByRole('menuitem', { name: /^对准当前卡/u }));
    await expect.poll(() => cameraOnScreen().zoom, { timeout: 2000 }).toBe(1);

    await userEvent.click(zoomButton);
    await userEvent.click(page.getByRole('menuitem', { name: /^看全部/u }));
    await expect.poll(() => cameraOnScreen().zoom, { timeout: 2000 }).toBeLessThan(0.5);
  });
});
