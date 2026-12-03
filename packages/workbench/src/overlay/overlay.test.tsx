import '@openatelier/ui/theme.css';
import { useEffect, type ReactNode } from 'react';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderInWorkbench } from '../testing.tsx';
import { useUi, type MenuEntry, type UiState } from '../ui-store.ts';
import { OverlayLayer } from './overlay-layer.tsx';
import { fitIntoWindow } from './popover-position.ts';

const MENU_LABEL = '试菜单';
const OUTSIDE_LABEL = '外面';
const PLAIN_BUTTON = 'button';
const EDGE_MARGIN = 8;
const OVERLAY_VIEWPORT = { width: 900, height: 700 };
const menu = page.getByRole('menu', { name: MENU_LABEL });
const items = page.getByRole('menuitem');
const dialog = page.getByRole('alertdialog');
const toastList = page.getByRole('status');

function item(id: string, label: string, onSelect: () => void): MenuEntry {
  return { kind: 'item', id, label, onSelect };
}

function OverlayHost(props: { readonly onReady: (ui: UiState) => void }): ReactNode {
  const ui = useUi((state) => state);
  const { onReady } = props;
  useEffect(() => onReady(ui), [onReady, ui]);
  return (
    <>
      <button type={PLAIN_BUTTON}>{OUTSIDE_LABEL}</button>
      <OverlayLayer />
    </>
  );
}

/** 渲染浮层和一个「外面」按钮；返回往浮层里放菜单、确认框、提示的那份界面状态。 */
async function renderOverlay(): Promise<UiState> {
  // 菜单宽 300：窗口要够宽，弹层才会真的落在锚点上，而不是被挤回窗口里
  await page.viewport(OVERLAY_VIEWPORT.width, OVERLAY_VIEWPORT.height);
  let ui: UiState | undefined;
  const { runtime, unmount } = await renderInWorkbench(
    <OverlayHost
      onReady={(ready) => {
        ui ??= ready;
      }}
    />,
  );
  onTestFinished(async () => {
    await unmount();
    await runtime.dispose();
  });
  if (ui === undefined) {
    throw new Error('浮层没挂起来');
  }
  return ui;
}

function openMenuWith(
  ui: UiState,
  entries: readonly MenuEntry[],
  anchor = { x: 200, y: 150 },
): void {
  ui.openMenu({ anchor, label: MENU_LABEL, entries });
}

function askToConfirm(ui: UiState, onConfirm: () => void, isDanger = true): void {
  ui.askToConfirm({
    title: '真要这样？',
    body: '这步不能撤销',
    confirmLabel: '就这样',
    isDanger,
    onConfirm,
  });
}

function hotLabels(): (string | null)[] {
  return items
    .elements()
    .filter((element) => element.getAttribute('data-hot') === 'true')
    .map((element) => element.textContent);
}

describe('浮层定位', () => {
  test('弹层尽量放在锚点处；超出窗口就往回挪，整个弹层都看得见', () => {
    expect(fitIntoWindow({ x: 100, y: 120 }, { width: 200, height: 100 })).toEqual({
      left: 100,
      top: 120,
    });
    const atRightBottom = fitIntoWindow(
      { x: window.innerWidth, y: window.innerHeight },
      { width: 200, height: 100 },
    );
    expect(atRightBottom).toEqual({
      left: window.innerWidth - 200 - EDGE_MARGIN,
      top: window.innerHeight - 100 - EDGE_MARGIN,
    });
    expect(fitIntoWindow({ x: -50, y: -50 }, { width: 100, height: 50 })).toEqual({
      left: EDGE_MARGIN,
      top: EDGE_MARGIN,
    });
  });
});

describe('菜单', () => {
  test('按打开时给的内容画出标题、菜单项和分隔线，弹在锚点处', async () => {
    const ui = await renderOverlay();
    openMenuWith(ui, [
      { kind: 'heading', label: '这一组' },
      { kind: 'item', id: 'first', label: '第一项', icon: 'star', onSelect: () => undefined },
      { kind: 'separator' },
      {
        kind: 'item',
        id: 'off',
        label: '用不了',
        meta: '说明',
        isDisabled: true,
        onSelect: () => undefined,
      },
    ]);
    await expect.element(menu).toMatchTextContent('这一组第一项用不了说明');
    await expect.element(page.getByRole('menuitem', { name: /用不了/ })).toBeDisabled();
    expect(items.elements()).toHaveLength(2);
    // 弹出时有一下很短的位移动画，等它停下来再量
    await expect
      .poll(() => {
        const box = menu.element().getBoundingClientRect();
        return { left: box.left, top: box.top };
      })
      .toEqual({ left: 200, top: 150 });
  });

  test('点菜单项：执行它的动作，菜单随之关掉', async () => {
    const ui = await renderOverlay();
    const chosen = vi.fn<() => void>();
    openMenuWith(ui, [item('run', '执行', chosen)]);
    await userEvent.click(page.getByRole('menuitem', { name: '执行' }));
    expect(chosen).toHaveBeenCalledTimes(1);
    await expect.poll(() => menu.elements()).toHaveLength(0);
  });

  test('上下方向键在能点的项之间移动并绕回，回车执行当前那一项', async () => {
    const ui = await renderOverlay();
    const chosen = vi.fn<(id: string) => void>();
    openMenuWith(ui, [
      { kind: 'heading', label: '标题不参与' },
      item('a', '甲', () => chosen('a')),
      { kind: 'item', id: 'off', label: '用不了', isDisabled: true, onSelect: () => undefined },
      item('b', '乙', () => chosen('b')),
    ]);
    await expect.poll(hotLabels).toEqual(['甲']);
    await userEvent.keyboard('{ArrowDown}');
    expect(hotLabels()).toEqual(['乙']);
    await userEvent.keyboard('{ArrowDown}');
    expect(hotLabels()).toEqual(['甲']);
    await userEvent.keyboard('{ArrowUp}');
    expect(hotLabels()).toEqual(['乙']);
    await userEvent.keyboard('{Enter}');
    expect(chosen.mock.calls).toEqual([['b']]);
    expect(menu.elements()).toHaveLength(0);
  });

  test('一项都点不了时，方向键和回车都不出事', async () => {
    const ui = await renderOverlay();
    openMenuWith(ui, [
      { kind: 'item', id: 'off', label: '用不了', isDisabled: true, onSelect: () => undefined },
    ]);
    await expect.element(menu).toBeInTheDocument();
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(hotLabels()).toEqual([]);
    await expect.element(menu).toBeInTheDocument();
  });

  test('点菜单外面、按 Esc 都关掉菜单，不执行任何一项', async () => {
    const ui = await renderOverlay();
    const chosen = vi.fn<() => void>();
    openMenuWith(ui, [item('a', '甲', chosen)]);
    await userEvent.click(page.getByRole('button', { name: OUTSIDE_LABEL }));
    await expect.poll(() => menu.elements()).toHaveLength(0);
    openMenuWith(ui, [item('a', '甲', chosen)]);
    await expect.element(menu).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => menu.elements()).toHaveLength(0);
    expect(chosen).not.toHaveBeenCalled();
  });

  test('在菜单上点右键不弹浏览器自己的菜单', async () => {
    const ui = await renderOverlay();
    openMenuWith(ui, [item('a', '甲', () => undefined)]);
    await expect.element(menu).toBeInTheDocument();
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    menu.element().dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  test('弹在窗口右下角时整个菜单还看得见', async () => {
    const ui = await renderOverlay();
    openMenuWith(ui, [item('a', '甲', () => undefined)], {
      x: window.innerWidth - 2,
      y: window.innerHeight - 2,
    });
    await expect.element(menu).toBeInTheDocument();
    const box = menu.element().getBoundingClientRect();
    expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
  });

  test('打开确认框时顺手把菜单收起来', async () => {
    const ui = await renderOverlay();
    openMenuWith(ui, [item('a', '甲', () => undefined)]);
    await expect.element(menu).toBeInTheDocument();
    askToConfirm(ui, () => undefined);
    await expect.poll(() => menu.elements()).toHaveLength(0);
    await expect.element(dialog).toBeInTheDocument();
  });
});

describe('确认框', () => {
  test('点确认：先关框再执行；点取消、按 Esc 都不执行', async () => {
    const ui = await renderOverlay();
    const confirmed = vi.fn<() => void>();
    askToConfirm(ui, confirmed);
    await expect.element(dialog).toMatchTextContent('真要这样？这步不能撤销');
    await userEvent.click(dialog.getByRole('button', { name: '取消' }));
    await expect.poll(() => dialog.elements()).toHaveLength(0);
    askToConfirm(ui, confirmed);
    await expect.element(dialog).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => dialog.elements()).toHaveLength(0);
    expect(confirmed).not.toHaveBeenCalled();
    askToConfirm(ui, confirmed);
    await userEvent.click(dialog.getByRole('button', { name: '就这样' }));
    await expect.poll(() => dialog.elements()).toHaveLength(0);
    expect(confirmed).toHaveBeenCalledTimes(1);
  });

  test('危险的确认用危险色按钮，普通的用主要操作色', async () => {
    const ui = await renderOverlay();
    askToConfirm(ui, () => undefined);
    await expect.element(dialog).toBeInTheDocument();
    expect(
      getComputedStyle(dialog.getByRole('button', { name: '就这样' }).element()),
    ).toHaveProperty('backgroundColor', 'rgb(180, 65, 58)');
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => dialog.elements()).toHaveLength(0);
    askToConfirm(ui, () => undefined, false);
    await expect.element(dialog).toBeInTheDocument();
    expect(
      getComputedStyle(dialog.getByRole('button', { name: '就这样' }).element()),
    ).toHaveProperty('backgroundColor', 'rgb(32, 116, 74)');
  });
});

describe('底部提示', () => {
  test('提示一条条摞着显示，几秒后自己消失；警告那条用警告色的图标', async () => {
    const ui = await renderOverlay();
    ui.showToast('先说一句');
    ui.showToast('再说一句', 'warn');
    await expect.element(toastList).toMatchTextContent('先说一句再说一句');
    const tones = [...toastList.element().children].map((each) => each.getAttribute('data-tone'));
    expect(tones).toEqual(['info', 'warn']);
    await expect.poll(() => toastList.element().children.length, { timeout: 4000 }).toBe(0);
  });
});
