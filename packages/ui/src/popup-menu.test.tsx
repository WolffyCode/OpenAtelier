import './theme.css';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, onTestFinished, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { PopupMenu, type PopupMenuEntry } from './popup-menu.tsx';
import { isInShortcutPopup } from './shortcuts.tsx';

const MENU_LABEL = '这一项的菜单';
const ANCHOR = { x: 40, y: 40 };
const ENTRIES: readonly PopupMenuEntry[] = [
  { kind: 'item', id: 'open', label: '打开', letter: 'O' },
  { kind: 'item', id: 'paste', label: '粘贴', shortcutLabel: '⌘V', isDisabled: true },
  { kind: 'separator' },
  {
    kind: 'item',
    id: 'new',
    label: '新建',
    submenu: [
      { kind: 'item', id: 'new-folder', label: '文件夹', shortcutLabel: '⇧⌘N' },
      { kind: 'item', id: 'new-markdown', label: 'Markdown' },
    ],
  },
  { kind: 'item', id: 'hidden', label: '显示隐藏文件', isChecked: true },
  { kind: 'item', id: 'trash', label: '移到废纸篓', isDanger: true },
];

const PARKING_TEST_ID = 'pointer-parking';
const menu = page.getByRole('menu', { name: MENU_LABEL });

/**
 * 把鼠标挪到框的右下角、离开菜单：上一条用例点过的地方正好在这次菜单的某一项上时，菜单弹出来的动画会让那一项
 * 「被鼠标移到」、抢走键盘刚挪过去的高亮。
 */
async function parkPointer(): Promise<void> {
  await userEvent.hover(page.getByTestId(PARKING_TEST_ID));
}

// 一项的无障碍名后面还带着它的快捷键、字母，按开头认
function item(name: string) {
  return page.getByRole('menuitem', { name: new RegExp(`^${name}`, 'u') });
}

/** 把菜单画在一个 400 × 300 的框里，记下选了哪些、关了几次；`unmount` 是关掉它（调用方收起菜单）。 */
function show(entries: readonly PopupMenuEntry[] = ENTRIES, target?: HTMLElement) {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.body.appendChild(document.createElement('div'));
  container.style.cssText = 'position: relative; width: 400px; height: 300px;';
  const corner = container.appendChild(document.createElement('div'));
  corner.style.cssText = 'position: absolute; right: 0; bottom: 0; width: 8px; height: 8px;';
  corner.dataset.testid = PARKING_TEST_ID;
  // 菜单画在这个不占位置的节点里，定位它的还是外面那个框；鼠标停放的角落在它旁边，不会被渲染清掉
  const mount = container.appendChild(document.createElement('div'));
  mount.style.display = 'contents';
  const chosen: string[] = [];
  const closed: number[] = [];
  const root = createRoot(mount);
  act(() =>
    root.render(
      <PopupMenu
        label={MENU_LABEL}
        entries={entries}
        anchor={ANCHOR}
        onChoose={(id) => chosen.push(id)}
        onClose={() => closed.push(closed.length)}
        target={target}
      />,
    ),
  );
  let isMounted = true;
  const unmount = (): void => {
    if (isMounted) {
      isMounted = false;
      act(() => root.unmount());
    }
  };
  onTestFinished(() => {
    unmount();
    container.remove();
  });
  return { chosen, closed, container, unmount };
}

/** 页面上另一个能拿焦点的东西：打开菜单前焦点在它上面。 */
function focusableOutside(): HTMLButtonElement {
  const button = document.body.appendChild(document.createElement('button'));
  button.textContent = '页签';
  onTestFinished(() => button.remove());
  return button;
}

describe('弹出菜单', () => {
  test('画出每一项和它右边的键；打开时拿着键盘焦点，是快捷键的弹层', async () => {
    show();
    await expect.element(menu).toBeVisible();
    await expect.element(menu).toHaveFocus();
    await expect.element(item('粘贴')).toHaveTextContent('粘贴⌘V');
    expect(isInShortcutPopup(menu.element())).toBe(true);
    expect(menu.element().querySelectorAll('[role="separator"]')).toHaveLength(1);
  });

  test('点一项就是选它；点不了的项点了没反应', async () => {
    const { chosen } = show();
    await userEvent.click(item('粘贴'), { force: true });
    expect(chosen).toEqual([]);
    await userEvent.click(item('打开'));
    expect(chosen).toEqual(['open']);
  });

  test('打开时第一个能点的项亮着；↑↓ 在能点的项之间走、到头绕回来，↩ 选它；按字母直接选；Esc 关', async () => {
    const { chosen, closed } = show();
    await parkPointer();
    await expect.element(item('打开')).toHaveAttribute('data-hot', 'true');
    await userEvent.keyboard('{ArrowDown}');
    await expect.element(item('新建')).toHaveAttribute('data-hot', 'true');
    await userEvent.keyboard('{ArrowUp}{ArrowUp}');
    await expect.element(item('移到废纸篓')).toHaveAttribute('data-hot', 'true');
    await userEvent.keyboard('{Enter}');
    expect(chosen).toEqual(['trash']);
    await userEvent.keyboard('o');
    expect(chosen).toEqual(['trash', 'open']);
    await userEvent.keyboard('{Escape}');
    expect(closed).toHaveLength(1);
  });

  test('不是哪一项的字母的键什么都不选：别的字母、带 ⌘ 的组合键、Tab', async () => {
    const { chosen, closed } = show();
    await parkPointer();
    await userEvent.keyboard('z{Meta>}c{/Meta}{Tab}');
    expect(chosen).toEqual([]);
    expect(closed).toEqual([]);
    await expect.element(menu).toHaveFocus();
  });

  test('子菜单：→ 或 ↩ 打开、焦点进去，↩ 选里面的项；← 和 Esc 只关这一层', async () => {
    const { chosen, closed } = show();
    await parkPointer();
    await userEvent.keyboard('{ArrowDown}{ArrowRight}');
    const submenu = page.getByRole('menu', { name: '新建' });
    await expect.element(submenu).toHaveFocus();
    await expect.element(item('文件夹')).toHaveAttribute('data-hot', 'true');
    await userEvent.keyboard('{ArrowLeft}');
    await expect.element(submenu).not.toBeInTheDocument();
    await expect.element(menu).toHaveFocus();
    await userEvent.keyboard('{Enter}{ArrowDown}{Enter}');
    expect(chosen).toEqual(['new-markdown']);
    await userEvent.keyboard('{Escape}');
    await expect.element(submenu).not.toBeInTheDocument();
    expect(closed).toEqual([]);
  });

  test('鼠标移到带子菜单的项上就打开它；点里面的项选它', async () => {
    const { chosen } = show();
    await userEvent.hover(item('新建'));
    await userEvent.click(item('文件夹'));
    expect(chosen).toEqual(['new-folder']);
  });

  test('打勾的项读得出勾没勾', async () => {
    show();
    const checked = page.getByRole('menuitemcheckbox', { name: '显示隐藏文件' });
    await expect.element(checked).toHaveAttribute('aria-checked', 'true');
  });

  test('在菜单外面按下就关；在菜单里按下不关', async () => {
    const { closed, container } = show();
    await userEvent.click(item('粘贴'), { force: true });
    expect(closed).toEqual([]);
    container.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(closed).toHaveLength(1);
  });

  test('有一项带图标，整个菜单都留出图标那一列；右边能写一句说明（需求 0075）', async () => {
    show([
      { kind: 'item', id: 'new-tab', label: '新增页签', icon: 'plus', shortcutLabel: '⌘T' },
      { kind: 'item', id: 'delete', label: '删除画布…', hint: '3 张卡', isDanger: true },
    ]);
    await expect.element(item('新增页签')).toBeVisible();
    const slots = menu.element().querySelectorAll('[data-icon-slot]');
    expect(slots).toHaveLength(2);
    expect(slots[0]?.querySelector('svg')).not.toBeNull();
    expect(slots[1]?.querySelector('svg')).toBeNull();
    await expect.element(item('删除画布')).toHaveTextContent('删除画布…3 张卡');
  });

  test('对着的那个东西开着菜单时带 data-menu-target，菜单收起来就撤掉（需求 0075）', async () => {
    const target = focusableOutside();
    const { unmount } = show(ENTRIES, target);
    await expect.element(menu).toBeVisible();
    expect(target.dataset.menuTarget).toBe('true');
    unmount();
    expect(target.dataset.menuTarget).toBeUndefined();
  });

  test('收起来时焦点还在菜单里，就还给打开前有焦点的地方；焦点已经被挪走就不抢（需求 0075）', async () => {
    const opener = focusableOutside();
    opener.focus();
    const first = show();
    await expect.element(menu).toHaveFocus();
    first.unmount();
    expect(document.activeElement).toBe(opener);

    const elsewhere = focusableOutside();
    opener.focus();
    const second = show();
    await expect.element(menu).toHaveFocus();
    elsewhere.focus();
    second.unmount();
    expect(document.activeElement).toBe(elsewhere);
  });

  test('放不下时整个菜单往回挪，还在框里', async () => {
    const { container } = show(ENTRIES);
    const bounds = container.getBoundingClientRect();
    const far = document.body.appendChild(document.createElement('div'));
    far.style.cssText = 'position: relative; width: 400px; height: 300px;';
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
    const root = createRoot(far);
    act(() =>
      root.render(
        <PopupMenu
          label={MENU_LABEL}
          entries={ENTRIES}
          anchor={{ x: bounds.right + 5000, y: bounds.bottom + 5000 }}
          onChoose={() => undefined}
          onClose={() => undefined}
        />,
      ),
    );
    onTestFinished(() => {
      act(() => root.unmount());
      far.remove();
    });
    const farBounds = far.getBoundingClientRect();
    const placed = far.querySelector('[role="menu"]')?.getBoundingClientRect();
    expect(placed?.right).toBeLessThanOrEqual(farBounds.right);
    expect(placed?.bottom).toBeLessThanOrEqual(farBounds.bottom);
  });
});
