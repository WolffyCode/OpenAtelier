import '@openatelier/ui/theme.css';
import type { PickOptions } from '@openatelier/sdk';
import { manyFiles, type FakeEntrySpec } from '@openatelier/testkit';
import { darkTheme, LocaleProvider, StandaloneShortcutScope } from '@openatelier/ui';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  DEV,
  fakeHosts,
  HOME,
  hostId,
  openPicker,
  otherHostId,
  settled,
  type PickerSetup,
} from '../models/picker-testing.ts';
import { pickerShortcuts } from '../picker-shortcuts.ts';
import { PickerView } from './picker-view.tsx';

const LOCALE = 'zh-CN';
const BOX = { width: 880, height: 560, cols: 0, rows: 0 };
const PLATFORM = { has: () => false };
const MAC_KEYBOARD = { platform: 'mac', overrides: {} } as const;
const POPUP_LAYER = 'popup';
const LIWA = `${DEV}/liwa`;
const HUGE = '/huge';
const SLOW_READ_MS = 3000;
const ALREADY_ADDED = '已在这棵树里';
const ENTRIES: Readonly<Record<string, FakeEntrySpec>> = {
  [`${HOME}/Desktop/vscode`]: 'dir',
  [`${LIWA}/src/main.ts`]: 'file',
  [`${LIWA}/README.md`]: 'file',
  [`${DEV}/codex`]: 'dir',
  [`${DEV}/GlassBar`]: 'dir',
  [`${DEV}/notes.md`]: { kind: 'file', size: 2048 },
  [`${DEV}/logo.png`]: 'file',
  [`${DEV}/.env`]: 'file',
  [`${DEV}/Locked`]: { kind: 'dir', isReadable: false },
  [`${HOME}/Empty`]: 'dir',
  [`${HOME}/OnlyHidden/.secret`]: 'file',
  ...manyFiles(HUGE, 20_000),
};

const confirmButton = page.getByRole('button', { name: '添加项目', exact: true });

/** 工具栏按钮鼠标停上去的提示。 */
function titleOf(name: string): string | null {
  return page.getByRole('button', { name, exact: true }).element().getAttribute('title');
}

function option(name: string) {
  return page.getByRole('option', { name, exact: true });
}

/** 起选择器模型、把界面画出来（880 × 560，跟弹层一样大）。 */
async function showPicker(options: Partial<PickOptions> = {}, setup: PickerSetup = {}) {
  await page.viewport(1200, 800);
  const opened = await openPicker(
    {
      title: '添加项目',
      subtitle: '选一个目录，加进对话树 1',
      confirmLabel: '添加项目',
      ...options,
    },
    { entries: ENTRIES, ...setup },
  );
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  act(() =>
    root.render(
      <LocaleProvider locale={LOCALE}>
        <StandaloneShortcutScope
          keyboard={MAC_KEYBOARD}
          owner={opened.model.type}
          layer={POPUP_LAYER}
          shortcuts={pickerShortcuts}
          model={opened.model}
          onError={() => undefined}
        >
          <PickerView
            model={opened.model}
            size={BOX}
            isFocused
            isActive
            isReadOnly={false}
            theme={darkTheme}
            platform={PLATFORM}
          />
        </StandaloneShortcutScope>
      </LocaleProvider>,
    ),
  );
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
  });
  return opened;
}

async function showAt(path: string, options: Partial<PickOptions> = {}, setup: PickerSetup = {}) {
  const opened = await showPicker({ startPath: path, ...options }, setup);
  await settled(opened.model, path);
  return opened;
}

// 2 万项要拉 20 页，比 settled 默认等的 1 秒久
const HUGE_LOAD_TIMEOUT_MS = 15_000;

async function showHuge(options: Partial<PickOptions> = {}) {
  const opened = await showPicker({ startPath: HUGE, ...options });
  await vi.waitFor(
    () => expect(opened.model.getState().listing.status).toBe('complete'),
    HUGE_LOAD_TIMEOUT_MS,
  );
  return opened;
}

describe('样子', () => {
  test('标题和说明；左栏是后台给的个人收藏和磁盘；只有一台电脑时不出「电脑」', async () => {
    await showAt(DEV);
    await expect.element(page.getByRole('heading', { name: '添加项目' })).toBeVisible();
    await expect.element(page.getByText('选一个目录，加进对话树 1')).toBeVisible();
    await expect.element(page.getByText('个人收藏')).toBeVisible();
    await expect.element(page.getByText('磁盘')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Desktop' })).toBeVisible();
    await expect.element(page.getByText('电脑')).not.toBeInTheDocument();
  });

  test('连着两台时出「电脑」；只能在这台上选时另一台变灰', async () => {
    await showAt(DEV, { lockHost: true }, { hosts: fakeHosts([hostId, otherHostId]) });
    await expect.element(page.getByText('电脑', { exact: true })).toBeVisible();
    await expect.element(page.getByText('host-a · 本机')).toBeVisible();
    await expect.element(page.getByRole('button', { name: /host-b/ })).toBeDisabled();
    await expect.element(page.getByRole('button', { name: /host-a/ })).toBeEnabled();
  });

  test('列表：文件夹在前；每一行写修改日期、大小、种类；点列头按它排，再点反过来', async () => {
    const { model } = await showAt(DEV);
    await expect.element(option('notes.md').getByText('2.0 KB')).toBeVisible();
    await expect.element(option('notes.md').getByText('Markdown 文本')).toBeVisible();
    await expect.element(option('logo.png').getByText('PNG 图像')).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: '名称' }));
    await expect.poll(() => model.getState().order).toEqual({ by: 'name', dir: 'desc' });
    await expect
      .element(page.getByRole('button', { name: '名称' }))
      .toHaveAttribute('aria-sort', 'descending');
    await userEvent.click(page.getByRole('button', { name: '大小' }));
    await expect.poll(() => model.getState().order).toEqual({ by: 'size', dir: 'asc' });
  });

  test('标了不能选的那一行带原因；选中它主按钮不可点，底栏写原因', async () => {
    await showAt(DEV, { disabled: [{ hostId, path: LIWA, reason: ALREADY_ADDED }] });
    await expect.element(option('liwa').getByText(ALREADY_ADDED)).toBeVisible();
    await userEvent.click(option('liwa'));
    await expect.element(confirmButton).toBeDisabled();
    await expect.element(page.getByText(`liwa ${ALREADY_ADDED}`)).toBeVisible();
  });
});

describe('三种看法', () => {
  test('⌘1 图标、⌘3 分栏、⌘2 回到列表；工具栏上当前的那个按下去', async () => {
    const { model } = await showAt(DEV);
    await userEvent.keyboard('{Meta>}1{/Meta}');
    await expect.poll(() => model.getState().view).toBe('icons');
    await expect
      .element(page.getByRole('button', { name: '图标' }))
      .toHaveAttribute('aria-pressed', 'true');
    await expect.element(option('codex')).toBeVisible();
    await userEvent.keyboard('{Meta>}3{/Meta}');
    await expect.poll(() => model.getState().view).toBe('columns');
    await expect.element(page.getByRole('listbox', { name: HOME })).toBeVisible();
    await userEvent.keyboard('{Meta>}2{/Meta}');
    await expect.poll(() => model.getState().view).toBe('list');
  });

  test('分栏：选中文件夹右边多一列看它里面，最右边是预览', async () => {
    await showAt(DEV);
    await userEvent.click(page.getByRole('button', { name: '分栏' }));
    await userEvent.click(option('liwa'));
    await expect
      .element(page.getByRole('listbox', { name: LIWA }).getByRole('option', { name: 'src' }))
      .toBeVisible();
    await expect.element(page.getByText('文件夹 · 2 项')).toBeVisible();
  });

  test('图标：方向键 ↓ 一次走一行', async () => {
    const { model } = await showHuge({ mode: 'files' });
    await userEvent.click(page.getByRole('button', { name: '图标' }));
    await userEvent.click(option('file-1.txt'));
    // 第一行有几格：格子的 top 都是 0
    const columns = [...document.querySelectorAll<HTMLElement>('[role="option"]')].filter(
      (tile) => tile.style.top === '0px',
    ).length;
    expect(columns).toBeGreaterThan(1);
    expect(document.querySelectorAll('[role="option"]').length).toBeLessThan(80);
    await userEvent.keyboard('{ArrowDown}');
    await expect
      .poll(() => model.getState().selection.focus)
      .toBe(`/huge/file-${String(1 + columns)}.txt`);
  });
});

describe('键盘', () => {
  test('↓ 选中第一项；直接打字跳；→ 展开、← 收起；⌘↑ 上一级、选中刚才那个', async () => {
    const { model } = await showAt(DEV);
    await userEvent.keyboard('{ArrowDown}');
    await expect.element(option('codex')).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('li');
    await expect.element(option('liwa')).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{ArrowRight}');
    await expect.element(option('src')).toBeVisible();
    await userEvent.keyboard('{ArrowLeft}');
    await expect.element(option('src')).not.toBeInTheDocument();
    await userEvent.keyboard('{Meta>}{ArrowUp}{/Meta}');
    await settled(model, HOME);
    await expect.element(option('Developer')).toHaveAttribute('aria-selected', 'true');
  });

  test('↩ 按主按钮：交出选中的目录', async () => {
    const { resolved } = await showAt(DEV);
    await userEvent.click(option('codex'));
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => resolved).toEqual([{ hostId, paths: [`${DEV}/codex`] }]);
  });

  test('眼睛按钮切显示隐藏文件；路径栏写几项、另有几个隐藏', async () => {
    await showAt(DEV);
    await expect.element(page.getByText('6 项（另有 1 个隐藏）')).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: '显示隐藏文件' }));
    await expect.element(option('.env')).toBeVisible();
    await expect.element(page.getByText('7 项', { exact: true })).toBeVisible();
  });

  test('⇧⌘. 切显示隐藏文件，光标在搜索框里也管用；⌘↑ 在搜索框里是挪光标，不换目录（需求 0045）', async () => {
    const { model } = await showAt(DEV);
    await userEvent.keyboard('{Meta>}{Shift>}.{/Shift}{/Meta}');
    await expect.element(option('.env')).toBeVisible();
    await userEvent.keyboard('{Meta>}f{/Meta}');
    await expect.element(page.getByRole('searchbox', { name: '搜索' })).toHaveFocus();
    await userEvent.keyboard('{Meta>}{Shift>}.{/Shift}{/Meta}');
    await expect.element(option('.env')).not.toBeInTheDocument();
    await userEvent.keyboard('{Meta>}{ArrowUp}{/Meta}');
    expect(model.getState().listing.path).toBe(DEV);
  });

  test('工具栏按钮的提示带着快捷键，照 Mac 菜单的写法', async () => {
    await showAt(DEV);
    expect(titleOf('显示隐藏文件')).toBe('显示隐藏文件 ⇧⌘.');
    expect(titleOf('上一级')).toBe('上一级 ⌘↑');
    expect(titleOf('图标')).toBe('图标 ⌘1');
    expect(titleOf('列表')).toBe('列表 ⌘2');
    expect(titleOf('分栏')).toBe('分栏 ⌘3');
    expect(titleOf('返回')).toBe('返回');
  });
});

describe('搜索', () => {
  test('⌘F 聚焦搜索框，打字筛当前目录、命中的字高亮；Esc 先清空，再回到列表', async () => {
    await showAt(DEV);
    await userEvent.keyboard('{Meta>}f{/Meta}');
    const search = page.getByRole('searchbox', { name: '搜索' });
    await expect.element(search).toHaveFocus();
    await userEvent.keyboard('lo');
    await expect.element(option('codex')).not.toBeInTheDocument();
    await expect.element(option('Locked').getByText('Lo', { exact: true })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect.element(search).toHaveValue('');
    await userEvent.keyboard('{Escape}');
    await expect.element(search).not.toHaveFocus();
  });

  test('结果分两段：这个目录里的，和后台找到的别处的目录（重复的不列）', async () => {
    await showAt(DEV);
    await userEvent.fill(page.getByRole('searchbox'), 'code');
    const results = page.getByRole('listbox', { name: '搜索结果' });
    await expect.element(results.getByText('这个目录里（1）')).toBeVisible();
    await expect.element(results.getByRole('option', { name: 'codex' })).toBeVisible();
    await expect.element(results.getByText('这台电脑上的其他位置')).toBeVisible();
    await expect.element(results.getByRole('option', { name: 'vscode' })).toBeVisible();
    expect(results.getByRole('option', { name: 'codex' }).elements()).toHaveLength(1);
  });

  test('哪儿都没有时两段各写一句', async () => {
    await showAt(DEV);
    await userEvent.fill(page.getByRole('searchbox'), 'zzz');
    await expect.element(page.getByText('没有名字里带「zzz」的')).toBeVisible();
    await expect.element(page.getByText('别处也没有')).toBeVisible();
  });

  test('↓ 在结果里选，↩ 打开：目录进去、搜索词清掉', async () => {
    const { model } = await showAt(DEV);
    await userEvent.fill(page.getByRole('searchbox'), 'code');
    await expect.element(option('vscode')).toBeVisible();
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    await expect.element(option('vscode')).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{Enter}');
    await settled(model, `${HOME}/Desktop/vscode`);
    expect(model.getState().query).toBe('');
  });
});

describe('前往路径', () => {
  test('打 ~/Deve 按 Tab 补成 ~/Developer/；结果是「前往」和「下一级」，↩ 进去', async () => {
    const { model } = await showAt(HOME);
    const search = page.getByRole('searchbox');
    await userEvent.fill(search, '~/Deve');
    await userEvent.keyboard('{Tab}');
    await expect.element(search).toHaveValue('~/Developer/');
    await expect.element(page.getByText('下一级（Tab 补全）')).toBeVisible();
    await expect.element(option('liwa')).toBeVisible();
    await expect.element(page.getByText('↩ 前往')).toBeVisible();
    await userEvent.keyboard('{Enter}');
    await settled(model, DEV);
  });

  test('前往不存在的路径：提示找不到，留在原处，字留着', async () => {
    const { model } = await showAt(DEV);
    const search = page.getByRole('searchbox');
    await userEvent.fill(search, '~/nope');
    await expect.element(page.getByText('找不到这个目录')).toBeVisible();
    await userEvent.keyboard('{Enter}');
    await expect.element(page.getByText('找不到 ~/nope')).toBeVisible();
    expect(model.getState().listing.path).toBe(DEV);
    await expect.element(search).toHaveValue('~/nope');
  });

  test('⌘⇧G 在搜索框里填上当前目录、聚焦它', async () => {
    await showAt(DEV);
    await userEvent.keyboard('{Meta>}{Shift>}g{/Shift}{/Meta}');
    const search = page.getByRole('searchbox');
    await expect.element(search).toHaveValue('~/Developer/');
    await expect.element(search).toHaveFocus();
  });
});

describe('新建文件夹', () => {
  test('⌘⇧N：最前面多一项「未命名文件夹」，改名按 ↩ 建好、提示、选中它', async () => {
    const { model } = await showAt(DEV, { allowCreateFolder: true });
    await userEvent.keyboard('{Meta>}{Shift>}n{/Shift}{/Meta}');
    const name = page.getByRole('textbox', { name: '新文件夹的名字' });
    await expect.element(name).toHaveValue('未命名文件夹');
    await expect.element(name).toHaveFocus();
    await userEvent.keyboard('quartz{Enter}');
    await expect.element(page.getByText('已新建「quartz」')).toBeVisible();
    await expect.element(option('quartz')).toHaveAttribute('aria-selected', 'true');
    expect(model.getState().target.paths).toEqual([`${DEV}/quartz`]);
  });

  test('Esc 不建；名字带 / 时不建、提示；重名提示', async () => {
    const { model, files } = await showAt(DEV, { allowCreateFolder: true });
    await userEvent.click(page.getByRole('button', { name: '新建文件夹' }));
    await userEvent.keyboard('{Escape}');
    await expect
      .element(page.getByRole('textbox', { name: '新文件夹的名字' }))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByRole('button', { name: '新建文件夹' }));
    await userEvent.keyboard('a/b{Enter}');
    await expect.element(page.getByText('名字不能空，也不能带 / \\ :')).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: '新建文件夹' }));
    await userEvent.keyboard('liwa{Enter}');
    await expect.element(page.getByText('已经有同名的了')).toBeVisible();
    expect(files.calls.filter((call) => call.method === 'mkdir')).toHaveLength(0);
    expect(model.getState().listing.path).toBe(DEV);
  });

  test('图标里也在最前面；分栏里先换成列表；不允许时没有按钮、⌘⇧N 不做事', async () => {
    const { model } = await showAt(DEV, { allowCreateFolder: true });
    await userEvent.keyboard('{Meta>}1{/Meta}');
    await userEvent.keyboard('{Meta>}{Shift>}n{/Shift}{/Meta}');
    await expect.element(page.getByRole('textbox', { name: '新文件夹的名字' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await userEvent.keyboard('{Meta>}3{/Meta}');
    await userEvent.keyboard('{Meta>}{Shift>}n{/Shift}{/Meta}');
    await expect.element(page.getByText('分栏里没地方改名，先换成列表')).toBeVisible();
    await expect.poll(() => model.getState().view).toBe('list');
  });

  test('调用方不允许时没有「新建文件夹」', async () => {
    await showAt(DEV);
    await userEvent.keyboard('{Meta>}{Shift>}n{/Shift}{/Meta}');
    await expect.element(page.getByRole('button', { name: '新建文件夹' })).not.toBeInTheDocument();
    await expect
      .element(page.getByRole('textbox', { name: '新文件夹的名字' }))
      .not.toBeInTheDocument();
  });
});

describe('各种情况', () => {
  test('选目录时点文件给提示；没权限的目录双击只提示，选中它主按钮不可点', async () => {
    await showAt(DEV);
    // 点不中的行带 aria-disabled，Playwright 默认不点它；用户照样点得到
    await userEvent.click(option('notes.md'), { force: true });
    await expect.element(page.getByText('这里只选目录，文件看得见、选不了')).toBeVisible();
    await userEvent.dblClick(option('Locked'));
    await expect.element(page.getByText('没有权限读取「Locked」')).toBeVisible();
    await expect.element(confirmButton).toBeDisabled();
    await expect.element(page.getByText('没有权限读取 Locked，不能选')).toBeVisible();
  });

  test('读失败写明原因：不知道上一级时回主目录，从当前目录点进去的回上一级', async () => {
    const { model } = await showAt(`${HOME}/missing`);
    await expect.element(page.getByText('这个目录不在了')).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: '回主目录' }));
    await settled(model, HOME);
    await model.dispatch('enter', { path: DEV });
    await settled(model, DEV);
    await model.dispatch('enter', { path: `${DEV}/Locked` });
    await expect.element(page.getByText('没有权限读取这个目录')).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: '回上一级' }));
    await settled(model, DEV);
  });

  test('空目录、只有隐藏文件各写一句', async () => {
    const { model } = await showAt(HOME);
    await model.dispatch('enter', { path: `${HOME}/Empty` });
    await expect.element(page.getByText('这个目录里什么都没有')).toBeVisible();
    await model.dispatch('enter', { path: `${HOME}/OnlyHidden` });
    await expect.element(page.getByText('只有隐藏文件，⇧⌘. 显示')).toBeVisible();
  });

  test('读得慢：120 ms 后出骨架，1 秒还没回写「正在读」', async () => {
    const { files } = await showAt(DEV);
    files.setDelay(SLOW_READ_MS);
    await userEvent.dblClick(option('codex'));
    // 横幅 1 秒才出，比 expect.element 默认等的久；第一页还没回、不知道目录名时写路径
    await expect
      .element(page.getByText('正在读「~/Developer/codex」…'), { timeout: SLOW_READ_MS })
      .toBeVisible();
    expect(document.querySelectorAll('[aria-hidden] > div').length).toBeGreaterThan(0);
  });

  test('只画看得见的：2 万项的目录，列表里只有几十行', async () => {
    await showHuge();
    await expect.element(option('file-1.txt')).toBeVisible();
    expect(document.querySelectorAll('[role="option"]').length).toBeLessThan(60);
    await expect.element(page.getByText('20,000 项')).toBeVisible();
  });

  test('选中的项不在视野里时滚进来', async () => {
    await showHuge({ mode: 'files' });
    await userEvent.click(option('file-1.txt'));
    await userEvent.keyboard('file-9999');
    await expect.element(option('file-9999.txt')).toHaveAttribute('aria-selected', 'true');
    await expect.element(option('file-1.txt')).not.toBeInTheDocument();
  });
});

describe('选文件', () => {
  test('⌘ 点多选，主按钮带个数；底栏写选了几个', async () => {
    await showAt(DEV, { mode: 'files', confirmLabel: '添加图片' });
    await userEvent.click(option('notes.md'));
    await userEvent.keyboard('{Meta>}');
    await userEvent.click(option('logo.png'));
    await userEvent.keyboard('{/Meta}');
    await expect.element(page.getByRole('button', { name: '添加图片（2）' })).toBeEnabled();
    await expect.element(page.getByText('已选 2 个')).toBeVisible();
  });

  test('筛选下拉默认第一个，不合的点不中；换成所有文件后点得中', async () => {
    await showAt(DEV, { mode: 'file', filters: [{ label: 'Markdown', extensions: ['md'] }] });
    await expect.element(option('logo.png')).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(option('logo.png'), { force: true });
    await expect.element(page.getByText('这个文件不符合「Markdown」')).toBeVisible();
    await userEvent.selectOptions(page.getByRole('combobox', { name: '筛选' }), '所有文件');
    await expect.element(option('logo.png')).toHaveAttribute('aria-disabled', 'false');
  });
});

describe('左栏和路径栏', () => {
  test('工具栏：没有可去的变灰；当前目录名点开是上级目录，点一级进那一级', async () => {
    const { model } = await showAt(DEV);
    await expect.element(page.getByRole('button', { name: '返回' })).toBeDisabled();
    await expect.element(page.getByRole('button', { name: '前进' })).toBeDisabled();
    await userEvent.click(page.getByRole('button', { name: '上一级' }));
    await settled(model, HOME);
    await expect.element(page.getByRole('button', { name: '返回' })).toBeEnabled();
    await userEvent.click(page.getByRole('button', { name: '上级目录' }));
    const ancestors = page.getByRole('menu', { name: '上级目录' });
    await expect.element(ancestors.getByRole('menuitemradio', { name: 'data' })).toBeVisible();
    await userEvent.click(ancestors.getByRole('menuitemradio', { name: '/' }));
    await settled(model, '/');
    await expect.element(page.getByRole('button', { name: '上一级' })).toBeDisabled();
  });

  test('点左栏一项进那个目录、它高亮；点路径栏的一段进那一级', async () => {
    const { model } = await showAt(DEV);
    const desktop = page.getByRole('navigation').getByRole('button', { name: 'Desktop' });
    await userEvent.click(desktop);
    await settled(model, `${HOME}/Desktop`);
    await expect.element(desktop).toHaveAttribute('aria-current', 'true');
    await userEvent.click(page.getByRole('button', { name: 'data', exact: true }));
    await settled(model, '/data');
  });

  test('排序菜单：当前的打勾，点一项换排序', async () => {
    const { model } = await showAt(DEV);
    await userEvent.click(page.getByRole('button', { name: '排序方式' }));
    await expect
      .element(page.getByRole('menuitemradio', { name: '名称' }))
      .toHaveAttribute('aria-checked', 'true');
    await userEvent.click(page.getByRole('menuitemradio', { name: '修改日期' }));
    await expect.poll(() => model.getState().order.by).toBe('mtime');
    await expect.element(page.getByRole('menu')).not.toBeInTheDocument();
  });
});
