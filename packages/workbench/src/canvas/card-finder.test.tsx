import '@openatelier/ui/theme.css';
import type { CardId } from '@openatelier/sdk';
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

const FIRST = { x: 12, y: 12, w: 228, h: 308 };
const SECOND = { x: 300, y: 12, w: 228, h: 308 };
const FAR = { x: 4000, y: 2000, w: 228, h: 308 };
const finder = page.getByRole('dialog', { name: '找卡片' });
const island = page.getByRole('toolbar', { name: '浮岛' });
const findButton = island.getByRole('button', { name: '找卡片' });
// 从浮岛长出来的东西离浮岛 6（island-geometry.ts 的 POPOVER_GAP）
const POPOVER_GAP = 6;
const finderInput = finder.getByRole('textbox', { name: '找卡片' });

/** 在窗口上发一次按键（⌘ 按着）。 */
function pressShortcut(init: KeyboardEventInit): void {
  window.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, metaKey: true, ...init }),
  );
}

const META_E = { key: 'e', code: 'KeyE' };
const META_SHIFT_1 = { key: '!', code: 'Digit1', shiftKey: true };
const META_SHIFT_2 = { key: '@', code: 'Digit2', shiftKey: true };

/** 点一下卡里的便签框：选中它。 */
async function select(cardId: CardId): Promise<void> {
  await userEvent.click(cardLocator(cardId).getByRole('textbox'));
  await expect.poll(() => cardElement(cardId).getAttribute('data-focused')).toBe('true');
}

/** 这张卡此刻在不在画布区里整个看得见。 */
function isFullyInView(cardId: CardId): boolean {
  const area = canvasArea().getBoundingClientRect();
  const box = cardElement(cardId).getBoundingClientRect();
  return (
    box.left >= area.left - 1 &&
    box.top >= area.top - 1 &&
    box.right <= area.right + 1 &&
    box.bottom <= area.bottom + 1
  );
}

describe('看全部、对准当前卡（需求 0191）', () => {
  test('⇧⌘1：镜头飞到所有卡都在眼前，缩小了但不超过 100%', async () => {
    const { runtime } = await renderWorkbench();
    const first = await placeCard(runtime, FIRST);
    const far = await placeCard(runtime, FAR);
    pressShortcut(META_SHIFT_1);
    await expect.poll(() => cameraOnScreen().zoom, { timeout: 2000 }).toBeLessThan(1);
    await expect.poll(() => isFullyInView(far), { timeout: 2000 }).toBe(true);
    expect(isFullyInView(first)).toBe(true);
  });

  test('只有一张小卡时 ⇧⌘1 不放大：还是 100%，卡在正中', async () => {
    const { runtime } = await renderWorkbench();
    const only = await placeCard(runtime, FIRST);
    pressShortcut(META_SHIFT_1);
    await expect.poll(() => cameraOnScreen().x, { timeout: 2000 }).not.toBe(0);
    expect(cameraOnScreen().zoom).toBe(1);
    const area = canvasArea().getBoundingClientRect();
    const box = cardElement(only).getBoundingClientRect();
    await expect
      .poll(() => cardElement(only).getBoundingClientRect().left + box.width / 2, { timeout: 2000 })
      .toBeCloseTo(area.left + area.width / 2, 0);
  });

  test('⇧⌘2：镜头飞到选中的卡、把它框在眼前；没选中卡时不动', async () => {
    const { runtime } = await renderWorkbench();
    const first = await placeCard(runtime, FIRST);
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: { x: 3000, y: 0, zoom: 1 } });
    await expect.poll(() => cameraOnScreen().x).toBe(3000);
    pressShortcut(META_SHIFT_2);
    expect(cameraOnScreen().x).toBe(3000);

    // 缩略档里卡的内容不接鼠标：先在 100% 时选中，再缩小
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: { x: 0, y: 0, zoom: 1 } });
    await select(first);
    await activeCanvasOf(runtime).dispatch('setCamera', { camera: { x: 0, y: 0, zoom: 0.4 } });
    await expect.poll(() => cameraOnScreen().zoom).toBe(0.4);
    pressShortcut(META_SHIFT_2);
    await expect.poll(() => cameraOnScreen().zoom, { timeout: 2000 }).toBe(1);
    expect(isFullyInView(first)).toBe(true);
  });
});

describe('找卡片 ⌘E（需求 0191）', () => {
  test('浮岛上的放大镜跟 ⌘E 一样：点了面板开着、光标在输入框里；面板从浮岛上面长出来、隔 6，不压住浮岛', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, FIRST);
    await userEvent.click(findButton);
    await expect.element(finderInput).toHaveFocus();
    const panel = finder.element();
    expect(panel.getAttribute('data-island-edge')).toBe('bottom');
    await Promise.all(panel.getAnimations().map((animation) => animation.finished));
    const bar = island.element().getBoundingClientRect();
    expect(panel.getBoundingClientRect().bottom).toBeCloseTo(bar.top - POPOVER_GAP, 0);
  });

  test('最近用过的在前，默认选中第二行：⌘E ↩ 回到上一张卡，镜头飞过去', async () => {
    const { runtime } = await renderWorkbench();
    const first = await placeCard(runtime, FIRST);
    const second = await placeCard(runtime, SECOND);
    await select(first);
    await select(second);
    pressShortcut(META_E);
    await expect.element(finderInput).toHaveFocus();
    const options = finder.getByRole('option');
    await expect
      .poll(() => options.elements().map((row) => row.getAttribute('data-card-finder-row')))
      .toEqual([second, first]);
    await expect.element(options.nth(1)).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{Enter}');
    await expect.element(finder).not.toBeInTheDocument();
    await expect.poll(() => cardElement(first).getAttribute('data-focused')).toBe('true');
  });

  test('打字按页签名筛，没对上的写「没有对得上的卡片」；↑↓ 挑，Esc 收起不动镜头', async () => {
    const { runtime } = await renderWorkbench();
    await placeCard(runtime, FIRST);
    const far = await placeCard(runtime, FAR);
    pressShortcut(META_E);
    await userEvent.fill(finderInput, '没有这种卡');
    await expect.element(finder.getByText('没有对得上的卡片')).toBeVisible();
    await userEvent.fill(finderInput, '');
    await expect.poll(() => finder.getByRole('option').elements().length).toBe(2);
    // 打过字就从第一行起：↓ 到第二行
    await userEvent.keyboard('{ArrowDown}');
    await expect
      .element(finder.getByRole('option').nth(1))
      .toHaveAttribute('aria-selected', 'true');
    const before = cameraOnScreen();
    await userEvent.keyboard('{Escape}');
    await expect.element(finder).not.toBeInTheDocument();
    expect(cameraOnScreen()).toEqual(before);

    pressShortcut(META_E);
    await expect
      .poll(() =>
        finder
          .getByRole('option')
          .elements()
          .map((row) => row.getAttribute('data-card-finder-row')),
      )
      .toContain(far);
    await finder.getByRole('option').nth(1).click();
    await expect.element(finder).not.toBeInTheDocument();
    await expect.poll(() => isFullyInView(far), { timeout: 2000 }).toBe(true);
  });
});
