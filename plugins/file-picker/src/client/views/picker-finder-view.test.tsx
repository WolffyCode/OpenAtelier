import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { DEV, HOME, selected, settled } from '../models/picker-testing.ts';
import { LIWA, option, showAt } from './picker-view-testing.tsx';

// 需求 0060：左栏的位置、标签，点标签出列表；拖右下角改大小，双击回默认
const TAGS = [
  { name: '红色', color: 'red', paths: [`${DEV}/notes.md`, LIWA] },
  { name: '工作', color: 'none', paths: [] },
] as const;
// 测试页 1200 × 800（picker-view-testing.tsx）：默认占窗口的 70%（需求 0220）
const PAGE = { width: 1200, height: 800 };
const DEFAULT_SIZE = { width: 840, height: 560 };
const MIN_SIZE = { width: 640, height: 400 };
const WIDER_PAGE = { width: 1600, height: 1000 };
const DRAG = { x: 50, y: 40 };
const RESIZE_TITLE = '拖动改大小，双击回到默认大小';

function pickerBox(): HTMLElement {
  const corner = page.getByTitle(RESIZE_TITLE).element();
  const box = corner.parentElement;
  if (box === null) {
    throw new Error('右下角的把手不在选择器里');
  }
  return box;
}

function sizeOf(element: HTMLElement) {
  const { width, height } = element.getBoundingClientRect();
  return { width: Math.round(width), height: Math.round(height) };
}

/** 像素大小占测试页的比例：记在选择器记忆里的是它。 */
function ratioOfPage(size: { readonly width: number; readonly height: number }) {
  return { width: size.width / PAGE.width, height: size.height / PAGE.height };
}

/** 按住右下角拖 `delta`，松手。 */
function dragCorner(delta: { readonly x: number; readonly y: number }): void {
  const corner = page.getByTitle(RESIZE_TITLE).element();
  const { right, bottom } = corner.getBoundingClientRect();
  const start = { clientX: right - 2, clientY: bottom - 2 };
  corner.dispatchEvent(new PointerEvent('pointerdown', { ...start, bubbles: true, button: 0 }));
  const end = { clientX: start.clientX + delta.x, clientY: start.clientY + delta.y };
  window.dispatchEvent(new PointerEvent('pointermove', { ...end, bubbles: true }));
  window.dispatchEvent(new PointerEvent('pointerup', { ...end, bubbles: true }));
}

describe('左栏跟访达一样', () => {
  test('个人收藏、位置、标签三节；标签带颜色点，没有标签时这一节不出', async () => {
    await showAt(DEV, {}, { tags: TAGS });
    await expect.element(page.getByText('个人收藏')).toBeVisible();
    await expect.element(page.getByText('位置', { exact: true })).toBeVisible();
    await expect.element(page.getByText('标签', { exact: true })).toBeVisible();
    const red = page.getByRole('button', { name: '红色' });
    await expect.element(red).toBeVisible();
    const dot = red.element().querySelector('[data-color]');
    expect(dot?.getAttribute('data-color')).toBe('red');
  });

  test('没有标签：不出「标签」一节', async () => {
    await showAt(DEV);
    await expect.element(page.getByText('个人收藏')).toBeVisible();
    await expect.element(page.getByText('标签', { exact: true })).not.toBeInTheDocument();
  });

  test('点标签：内容区列带它的项，那个标签亮着；点一个文件进它的目录选中它', async () => {
    const { model } = await showAt(HOME, {}, { tags: TAGS });
    await userEvent.click(page.getByRole('button', { name: '红色' }));
    await expect.element(page.getByRole('listbox', { name: '带「红色」标签的' })).toBeVisible();
    await expect.element(option('liwa')).toBeVisible();
    await expect.element(option('notes.md')).toBeVisible();
    await expect
      .element(page.getByRole('button', { name: '红色' }))
      .toHaveAttribute('aria-current', 'true');
    await userEvent.click(option('notes.md'));
    await settled(model, DEV);
    expect(selected(model)).toEqual([`${DEV}/notes.md`]);
    await expect
      .element(page.getByRole('button', { name: '红色' }))
      .toHaveAttribute('aria-current', 'false');
  });

  test('标签列表里 ↓ ↩ 前往，Esc 回到目录', async () => {
    const { model } = await showAt(HOME, {}, { tags: TAGS });
    await userEvent.click(page.getByRole('button', { name: '红色' }));
    await expect.element(option('liwa')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(model.getState().tagged).toBeNull());
    await userEvent.click(page.getByRole('button', { name: '红色' }));
    await expect.element(option('liwa')).toBeVisible();
    await userEvent.keyboard('{ArrowDown}');
    await expect.element(option('liwa')).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{Enter}');
    await settled(model, LIWA);
  });

  test('没有带它的：写明没有', async () => {
    await showAt(HOME, {}, { tags: TAGS });
    await userEvent.click(page.getByRole('button', { name: '工作' }));
    await expect.element(page.getByText('没有带这个标签的')).toBeVisible();
  });
});

describe('弹框改大小', () => {
  test('默认占窗口宽、高的 70%，窗口换了大小也是 70%（需求 0220）', async () => {
    await showAt(DEV);
    expect(sizeOf(pickerBox())).toEqual(DEFAULT_SIZE);
    await page.viewport(WIDER_PAGE.width, WIDER_PAGE.height);
    await vi.waitFor(() => expect(sizeOf(pickerBox())).toEqual({ width: 1120, height: 700 }));
  });

  test('拖右下角：两边一起长，松手按占窗口的比例记下；双击回到默认大小', async () => {
    const { model } = await showAt(DEV);
    expect(sizeOf(pickerBox())).toEqual(DEFAULT_SIZE);
    dragCorner(DRAG);
    const grown = {
      width: DEFAULT_SIZE.width + DRAG.x * 2,
      height: DEFAULT_SIZE.height + DRAG.y * 2,
    };
    await vi.waitFor(() => expect(model.getState().size).toEqual(ratioOfPage(grown)));
    expect(sizeOf(pickerBox())).toEqual(grown);
    await userEvent.dblClick(page.getByTitle(RESIZE_TITLE));
    await vi.waitFor(() => expect(model.getState().size).toBeNull());
    expect(sizeOf(pickerBox())).toEqual(DEFAULT_SIZE);
  });

  test('缩不到 640×400 以下', async () => {
    const { model } = await showAt(DEV);
    dragCorner({ x: -1000, y: -1000 });
    await vi.waitFor(() => expect(model.getState().size).toEqual(ratioOfPage(MIN_SIZE)));
    expect(sizeOf(pickerBox())).toEqual(MIN_SIZE);
  });

  test('记下的大小：再打开照这个大小；窗口变大，弹框按同样的比例跟着变大', async () => {
    const remembered = { width: 1000, height: 640 };
    const { model } = await showAt(DEV);
    await model.dispatch('setSize', { size: ratioOfPage(remembered) });
    await vi.waitFor(() => expect(sizeOf(pickerBox())).toEqual(remembered));
    await page.viewport(WIDER_PAGE.width, WIDER_PAGE.height);
    await vi.waitFor(() => expect(sizeOf(pickerBox())).toEqual({ width: 1333, height: 800 }));
  });
});
