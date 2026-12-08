// 选择器里对文件动手的界面（需求 0047）：右键菜单、新建和重命名的名字框、拷贝粘贴、重名框、删除
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { createRecordingClipboard } from '@openatelier/testkit';
import { DEV, fakeHosts, hostId, names } from '../models/picker-testing.ts';
import { LIWA, option, showAt } from './picker-view-testing.tsx';

const RIGHT_BUTTON = { button: 'right' } as const;
const LOCAL_HOST = { hosts: fakeHosts([hostId]) };

const nameBox = page.getByRole('textbox', { name: '名字' });

/** 名字框里选着从哪到哪。 */
function selectionOfNameBox(): (number | null)[] {
  const input = nameBox.element();
  return input instanceof HTMLInputElement ? [input.selectionStart, input.selectionEnd] : [];
}
const content = page.getByRole('listbox', { name: '目录内容' });

// 一项的无障碍名后面还带着它的快捷键：名字后面接着键或者到头才算（「拷贝」不认成「拷贝路径」）
function menuItem(name: string) {
  return page.getByRole('menuitem', { name: new RegExp(`^${name}\\s*([⌃⌥⇧⌘].*)?$`, 'u') });
}

function itemMenu(name: string) {
  return page.getByRole('menu', { name: `「${name}」的菜单` });
}

const blankMenu = page.getByRole('menu', { name: '这个目录的菜单' });

/** 在目录内容下面的空白处点右键（880 × 560 的选择器里，几行内容下面都是空的）。 */
async function rightClickBlank(): Promise<void> {
  const box = content.element().getBoundingClientRect();
  await userEvent.click(content, {
    ...RIGHT_BUTTON,
    position: { x: box.width / 2, y: box.height - 20 },
  });
}

describe('右键菜单', () => {
  test('在一项上点右键：先选中它，出它的菜单，带快捷键的项右边写着键', async () => {
    await showAt(DEV, {}, LOCAL_HOST);
    await userEvent.click(option('liwa'), RIGHT_BUTTON);
    await expect.element(itemMenu('liwa')).toBeVisible();
    await expect.element(option('liwa')).toHaveAttribute('aria-selected', 'true');
    await expect.element(menuItem('打开')).toHaveTextContent('打开⌘↓');
    await expect.element(menuItem('拷贝')).toHaveTextContent('拷贝⌘C');
    await expect.element(menuItem('移到废纸篓')).toHaveTextContent('移到废纸篓⌘⌫');
    await expect.element(menuItem('在访达中显示')).toBeVisible();
    await expect.element(menuItem('粘贴')).toHaveAttribute('aria-disabled', 'true');
  });

  test('选不了的项（选目录时的文件）也有菜单，对着它画一圈，不改选中的项', async () => {
    const { model } = await showAt(DEV);
    await userEvent.click(option('liwa'));
    await userEvent.click(option('notes.md'), { ...RIGHT_BUTTON, force: true });
    await expect.element(itemMenu('notes.md')).toBeVisible();
    expect([...model.getState().selection.selected]).toEqual([LIWA]);
  });

  test('在空白处点右键：新建、粘贴、查看方式、排序方式、显示隐藏文件；当前的看法打着勾', async () => {
    const { model } = await showAt(DEV);
    await rightClickBlank();
    await expect.element(blankMenu).toBeVisible();
    await userEvent.hover(menuItem('查看方式'));
    await expect
      .element(page.getByRole('menuitemcheckbox', { name: /^列表/u }))
      .toHaveAttribute('aria-checked', 'true');
    await userEvent.click(page.getByRole('menuitemcheckbox', { name: /^图标/u }));
    await expect.poll(() => model.getState().view).toBe('icons');
    await expect.element(blankMenu).not.toBeInTheDocument();
  });

  test('图标里右键一项也出它的菜单；分栏里右键别的列里的一项，先换到那一列再出菜单', async () => {
    const { model } = await showAt(LIWA);
    await userEvent.keyboard('{Meta>}1{/Meta}');
    await userEvent.click(option('src'), RIGHT_BUTTON);
    await expect.element(itemMenu('src')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await userEvent.keyboard('{Meta>}3{/Meta}');
    const parentColumn = page.getByRole('listbox', { name: DEV });
    await userEvent.click(parentColumn.getByRole('option', { name: 'codex' }), RIGHT_BUTTON);
    await expect.element(itemMenu('codex')).toBeVisible();
    expect(model.getState().listing.path).toBe(DEV);
    expect([...model.getState().selection.selected]).toEqual([`${DEV}/codex`]);
  });

  test('连的不是本机时没有「在访达中显示」；搜索结果里没有右键菜单', async () => {
    await showAt(DEV);
    await userEvent.click(option('liwa'), RIGHT_BUTTON);
    await expect.element(itemMenu('liwa')).toBeVisible();
    await expect.element(menuItem('在访达中显示')).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await userEvent.keyboard('{Meta>}f{/Meta}');
    await userEvent.keyboard('li');
    await userEvent.click(page.getByRole('option', { name: 'liwa' }), RIGHT_BUTTON);
    await expect.element(page.getByRole('menu')).not.toBeInTheDocument();
  });

  test('⇧F10 打开选中那一项的菜单；菜单开着时选择器的快捷键不算；Esc 关掉、焦点回到目录内容', async () => {
    const { model } = await showAt(DEV);
    await userEvent.keyboard('{ArrowDown}{Shift>}{F10}{/Shift}');
    await expect.element(itemMenu('codex')).toBeVisible();
    await userEvent.keyboard('{Meta>}c{/Meta}');
    expect(model.getState().clipboard).toBeNull();
    await userEvent.keyboard('{Escape}');
    await expect.element(itemMenu('codex')).not.toBeInTheDocument();
    expect(model.getState().listing.path).toBe(DEV);
    await userEvent.keyboard('{ArrowDown}');
    await expect.element(option('GlassBar')).toHaveAttribute('aria-selected', 'true');
  });
});

describe('新建', () => {
  test('⇧⌘N：最前面多一项「未命名文件夹」，改名按 ↩ 建好、提示、选中它', async () => {
    const { model } = await showAt(DEV);
    await userEvent.keyboard('{Meta>}{Shift>}n{/Shift}{/Meta}');
    await expect.element(nameBox).toHaveValue('未命名文件夹');
    await expect.element(nameBox).toHaveFocus();
    await userEvent.keyboard('quartz{Enter}');
    await expect.element(page.getByText('已新建「quartz」')).toBeVisible();
    await expect.element(option('quartz')).toHaveAttribute('aria-selected', 'true');
    expect(model.getState().target.paths).toEqual([`${DEV}/quartz`]);
  });

  test('右键「新建 ▸ Markdown」：默认名字「未命名.md」，选着扩展名以前的部分，↩ 建出文件', async () => {
    const { model, files } = await showAt(DEV);
    await rightClickBlank();
    await userEvent.hover(menuItem('新建'));
    await userEvent.click(menuItem('Markdown（.md）'));
    await expect.element(nameBox).toHaveValue('未命名.md');
    expect(selectionOfNameBox()).toEqual([0, '未命名'.length]);
    await userEvent.keyboard('plan{Enter}');
    await expect.element(page.getByText('已新建「plan.md」')).toBeVisible();
    expect(files.calls.filter((call) => call.method === 'createFile')).toHaveLength(1);
    expect(names(model)).toContain('plan.md');
  });

  test('Esc 不建；名字带 / 时不建、提示；重名提示', async () => {
    const { model, files } = await showAt(DEV);
    await userEvent.keyboard('{Meta>}{Shift>}n{/Shift}{/Meta}');
    await userEvent.keyboard('{Escape}');
    await expect.element(nameBox).not.toBeInTheDocument();
    await userEvent.keyboard('{Meta>}{Shift>}n{/Shift}{/Meta}');
    await userEvent.keyboard('a/b{Enter}');
    await expect.element(page.getByText('名字不能空，也不能带 / \\ :')).toBeVisible();
    await userEvent.keyboard('{Meta>}{Shift>}n{/Shift}{/Meta}');
    await userEvent.keyboard('liwa{Enter}');
    await expect.element(page.getByText('已经有同名的了')).toBeVisible();
    expect(files.calls.filter((call) => call.method === 'mkdir')).toHaveLength(0);
    expect(model.getState().listing.path).toBe(DEV);
  });

  test('图标里也在最前面；分栏里先换成列表；底栏没有「新建文件夹」按钮', async () => {
    const { model } = await showAt(DEV);
    await expect.element(page.getByRole('button', { name: '新建文件夹' })).not.toBeInTheDocument();
    await userEvent.keyboard('{Meta>}1{/Meta}');
    await userEvent.keyboard('{Meta>}{Shift>}n{/Shift}{/Meta}');
    await expect.element(nameBox).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await userEvent.keyboard('{Meta>}3{/Meta}');
    await userEvent.keyboard('{Meta>}{Shift>}n{/Shift}{/Meta}');
    await expect.element(page.getByText('分栏里没地方改名，先换成列表')).toBeVisible();
    await expect.poll(() => model.getState().view).toBe('list');
  });
});

describe('重命名', () => {
  test('右键「重命名…」：名字原地变成输入框、选着扩展名以前的部分，↩ 改好还选着它', async () => {
    const { model } = await showAt(DEV, { mode: 'file' });
    await userEvent.click(option('notes.md'), RIGHT_BUTTON);
    await userEvent.click(menuItem('重命名…'));
    await expect.element(nameBox).toHaveValue('notes.md');
    expect(selectionOfNameBox()).toEqual([0, 'notes'.length]);
    await userEvent.keyboard('ideas{Enter}');
    await expect.element(page.getByText('已改名为「ideas.md」')).toBeVisible();
    await expect.element(option('ideas.md')).toHaveAttribute('aria-selected', 'true');
    expect(names(model)).not.toContain('notes.md');
  });

  test('改到一半点别处也是改', async () => {
    const { model } = await showAt(DEV);
    await userEvent.click(option('codex'), RIGHT_BUTTON);
    await userEvent.click(menuItem('重命名…'));
    await userEvent.keyboard('quartz');
    await userEvent.click(page.getByRole('heading', { name: '添加项目' }));
    await expect.element(page.getByText('已改名为「quartz」')).toBeVisible();
    expect(names(model)).toContain('quartz');
  });

  test('Esc 不改；重名不改、提示；正在改名时 ⌘D 不制作副本', async () => {
    const { model, files } = await showAt(DEV);
    await userEvent.click(option('liwa'), RIGHT_BUTTON);
    await userEvent.click(menuItem('重命名…'));
    await userEvent.keyboard('{Meta>}d{/Meta}');
    await userEvent.keyboard('other{Escape}');
    await expect.element(nameBox).not.toBeInTheDocument();
    await userEvent.click(option('liwa'), RIGHT_BUTTON);
    await userEvent.click(menuItem('重命名…'));
    await userEvent.keyboard('codex{Enter}');
    await expect.element(page.getByText('已经有同名的了')).toBeVisible();
    expect(files.calls.filter((call) => ['move', 'copy'].includes(call.method))).toEqual([]);
    expect(names(model)).toContain('liwa');
  });
});

describe('拷贝、剪切、粘贴', () => {
  test('⌘C 拷贝，进另一个目录 ⌘V：那边多一份、选中它', async () => {
    const { model } = await showAt(DEV, { mode: 'file' });
    await userEvent.click(option('notes.md'));
    await userEvent.keyboard('{Meta>}c{/Meta}');
    await expect.element(page.getByText('已拷贝 1 项，到要放的目录里粘贴')).toBeVisible();
    await userEvent.dblClick(option('codex'));
    await expect.poll(() => model.getState().listing.path).toBe(`${DEV}/codex`);
    await userEvent.keyboard('{Meta>}v{/Meta}');
    await expect.element(page.getByText('已粘贴 1 项')).toBeVisible();
    await expect.element(option('notes.md')).toHaveAttribute('aria-selected', 'true');
  });

  test('⌘X 剪切的项变淡；⌘D 制作副本叫「名字 副本」', async () => {
    const { model } = await showAt(DEV, { mode: 'file' });
    await userEvent.click(option('notes.md'));
    await userEvent.keyboard('{Meta>}x{/Meta}');
    await expect.element(option('notes.md')).toHaveStyle({ opacity: '0.45' });
    await userEvent.keyboard('{Meta>}d{/Meta}');
    await expect.element(page.getByText('已制作 1 个副本')).toBeVisible();
    expect(names(model)).toContain('notes 副本.md');
  });

  test('那边有同名的：弹框问，「保留两者」新的叫「名字 2」；Esc 是停止', async () => {
    const { model } = await showAt(LIWA, { mode: 'file' });
    await userEvent.click(option('README.md'));
    await userEvent.keyboard('{Meta>}c{/Meta}');
    await model.dispatch('createItem', { kind: 'folder', name: 'docs' });
    await model.dispatch('createItem', { kind: 'file', name: 'x.md' });
    await userEvent.dblClick(option('docs'));
    await expect.poll(() => model.getState().listing.path).toBe(`${LIWA}/docs`);
    await model.dispatch('createItem', { kind: 'file', name: 'README.md' });
    await userEvent.keyboard('{Meta>}v{/Meta}');
    const dialog = page.getByRole('alertdialog', { name: '这里已经有「README.md」了' });
    await expect.element(dialog).toBeVisible();
    await expect.element(page.getByRole('button', { name: '保留两者' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await expect.element(dialog).not.toBeInTheDocument();
    expect(names(model)).toEqual(['README.md']);
    expect(model.getState().listing.path).toBe(`${LIWA}/docs`);

    await userEvent.keyboard('{Meta>}v{/Meta}');
    await userEvent.click(page.getByRole('button', { name: '保留两者' }));
    await expect.element(page.getByText('已粘贴 1 项')).toBeVisible();
    expect(names(model)).toEqual(['README 2.md', 'README.md']);
  });

  test('⌥⌘V：拷贝的也是挪过来，原来的地方没有了', async () => {
    const { model, files } = await showAt(DEV, { mode: 'file' });
    await userEvent.click(option('notes.md'));
    await userEvent.keyboard('{Meta>}c{/Meta}');
    await userEvent.dblClick(option('codex'));
    await expect.poll(() => model.getState().listing.path).toBe(`${DEV}/codex`);
    await userEvent.keyboard('{Meta>}{Alt>}v{/Alt}{/Meta}');
    await expect.element(page.getByText('已粘贴 1 项')).toBeVisible();
    expect(files.calls.filter((call) => call.method === 'move')).toHaveLength(1);
    expect(model.getState().clipboard).toBeNull();
  });

  test('光标在搜索框里时 ⌘C ⌘V 是编辑文字，不动文件', async () => {
    const { model } = await showAt(DEV);
    await userEvent.click(option('liwa'));
    await userEvent.keyboard('{Meta>}f{/Meta}');
    await userEvent.keyboard('{Meta>}c{/Meta}{Meta>}x{/Meta}');
    expect(model.getState().clipboard).toBeNull();
  });
});

describe('删除', () => {
  test('⌘⌫ 移到废纸篓：不问，提示一句', async () => {
    const { model, files } = await showAt(DEV);
    await userEvent.click(option('codex'));
    await userEvent.keyboard('{Meta>}{Backspace}{/Meta}');
    await expect.element(page.getByText('已移到废纸篓')).toBeVisible();
    expect(files.trashed).toEqual([`${DEV}/codex`]);
    expect(names(model)).not.toContain('codex');
  });

  test('没有立即删除（需求 0071）：菜单里没有这一项，⌥⌘⌫ 不删东西、不问', async () => {
    const { model, files } = await showAt(DEV);
    await userEvent.click(option('codex'), RIGHT_BUTTON);
    await expect.element(menuItem('移到废纸篓')).toBeVisible();
    await expect.element(menuItem('立即删除…')).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await userEvent.keyboard('{Meta>}{Alt>}{Backspace}{/Alt}{/Meta}');
    await expect.element(page.getByRole('alertdialog')).not.toBeInTheDocument();
    expect(names(model)).toContain('codex');
    expect(files.trashed).toEqual([]);
  });

  test('删不了的（没做成）照实提示', async () => {
    const { files } = await showAt('/data');
    await userEvent.click(option('tester'));
    await userEvent.keyboard('{Meta>}{Backspace}{/Meta}');
    await expect
      .element(page.getByText('「tester」动不了：它是系统要用的目录，或者要放进它自己里面'))
      .toBeVisible();
    expect(files.trashed).toEqual([]);
  });
});

describe('拷贝路径、在访达中显示、去常用位置', () => {
  test('右键「拷贝路径」、⌥⌘C 经模型命令把完整路径放进系统剪贴板；空白处拷的是当前目录', async () => {
    const systemClipboard = createRecordingClipboard();
    const nativeWrite = vi.spyOn(navigator.clipboard, 'writeText');
    await showAt(DEV, {}, { systemClipboard });
    await userEvent.click(option('liwa'), RIGHT_BUTTON);
    await userEvent.click(menuItem('拷贝路径'));
    await expect.element(page.getByText('已拷贝路径')).toBeVisible();
    await userEvent.keyboard('{ArrowUp}{Meta>}{Alt>}c{/Alt}{/Meta}');
    await rightClickBlank();
    await userEvent.click(menuItem('拷贝当前目录路径'));
    await expect.poll(() => systemClipboard.writes).toEqual([LIWA, `${DEV}/GlassBar`, DEV]);
    expect(nativeWrite).not.toHaveBeenCalled();
  });

  test('系统不让写剪贴板：提示路径没拷上，再点一次照常能拷（需求 0116）', async () => {
    const systemClipboard = createRecordingClipboard();
    await showAt(DEV, {}, { systemClipboard });
    systemClipboard.failNext('PERMISSION_DENIED');
    await userEvent.click(option('liwa'), RIGHT_BUTTON);
    await userEvent.click(menuItem('拷贝路径'));
    await expect.element(page.getByText('路径没拷进剪贴板')).toBeVisible();
    await userEvent.click(option('liwa'), RIGHT_BUTTON);
    await userEvent.click(menuItem('拷贝路径'));
    await expect.element(page.getByText('已拷贝路径')).toBeVisible();
    expect(systemClipboard.writes).toEqual([LIWA, LIWA]);
  });

  test('右键「在访达中显示」交给后台；⌘[ 返回、⌘] 前进；⇧⌘D 去桌面', async () => {
    const { model, files } = await showAt(DEV, {}, LOCAL_HOST);
    await userEvent.click(option('liwa'), RIGHT_BUTTON);
    await userEvent.click(menuItem('在访达中显示'));
    await expect.poll(() => files.revealed).toEqual([LIWA]);
    await userEvent.dblClick(option('liwa'));
    await expect.poll(() => model.getState().listing.path).toBe(LIWA);
    await userEvent.keyboard('{Meta>}[[{/Meta}');
    await expect.poll(() => model.getState().listing.path).toBe(DEV);
    await userEvent.keyboard('{Meta>}]{/Meta}');
    await expect.poll(() => model.getState().listing.path).toBe(LIWA);
    await userEvent.keyboard('{Meta>}{Shift>}d{/Shift}{/Meta}');
    await expect.poll(() => model.getState().listing.path).toBe('/data/tester/Desktop');
  });
});
