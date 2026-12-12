// 目录树卡连真 host（需求 0074）：在 host 的临时主目录里摆好文件夹，打开、展开收起、键盘走、打开文件、盘上改了跟着变、刷新后照旧；
// 新建、改名（需求 0079），拷贝剪切粘贴、拖动、撤销挪动（需求 0083）。移到废纸篓、在访达中显示、撤销新建和拷贝会动到
// 这台电脑真的废纸篓、会弹访达，只在单测里对假文件服务测
import { existsSync } from 'node:fs';
import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fillDirectory, type HostProcess } from '@openatelier/testkit/node';
import { storedStateSchema } from '@openatelier/sdk';
import { expect, test, type Page } from '@playwright/test';
import { clickInView, WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import { installClipboardProbe } from '../clipboard-page.ts';
import { HOST_START_TIMEOUT_MS, startPickerHost } from '../file-picker/picker-page.ts';
import { startPluginsHost } from '../settings/plugins-host.ts';
import { FileTreePage } from './file-tree-page.ts';

let host: HostProcess;
// 一行 22 像素，卡片 14 行高：一屏画几十行，加上下多画的也远不到 100 行
const MAX_DRAWN_ROWS = 100;
const BIG_FOLDER_SIZE = 10_000;
// 比 5 MB 的上限多一点
const BIG_TEXT_BYTES = 5_300_000;
const STICKY_FILES = 200;
const STICKY_TEST_ID = 'sticky-row';
// fillDirectory 建的是 file-0.txt 到 file-9999.txt，按自然顺序最后一个是它
const BIG_FOLDER_LAST = 'file-9999.txt';
// 建一万个文件在忙的机器上要几秒
const BIG_FOLDER_TIMEOUT_MS = 60_000;
// 起一台装出厂插件的 host 以外，用例本身在忙的机器上要的时间
const STATE_TEST_TIMEOUT_MS = 60_000;
const FILES_PLUGIN = 'openatelier.files';
const MISSING_FILE = 'ENOENT';

// 断言按中文界面写
const ZH_CN = 'zh-CN';
test.use({ locale: ZH_CN });

test.beforeAll(async () => {
  test.setTimeout(HOST_START_TIMEOUT_MS);
  host = await startPickerHost();
});

test.afterAll(async () => {
  await host.stop();
});

/** 一个小项目：两个文件夹（src 里有文件）、几个文件，还有不显示的 .git 和 .DS_Store。 */
async function makeProject(name: string, inHost: HostProcess = host): Promise<string> {
  const folder = join(inHost.userHome, name);
  await mkdir(join(folder, 'src', 'deep'), { recursive: true });
  await mkdir(join(folder, 'docs'));
  await mkdir(join(folder, '.git'));
  await writeFile(join(folder, '.DS_Store'), '');
  await writeFile(join(folder, '.env'), 'KEY=1');
  await writeFile(join(folder, 'README.md'), '# 你好\n第二行\n');
  await writeFile(join(folder, 'file10.txt'), '10');
  await writeFile(join(folder, 'file2.txt'), '2');
  await writeFile(join(folder, 'logo.png'), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));
  await writeFile(join(folder, 'src', 'index.ts'), 'export {};\n');
  await writeFile(join(folder, 'src', 'deep', 'a.ts'), '');
  return folder;
}

/**
 * 盘上这个文件现在的内容；还没有时是 `undefined`。目录树的新建、改名、拷、挪、粘贴都在后台经 host 做，命令一发就返回，
 * 机器忙时立刻去读会读在落盘之前（2026-12-11 合并门槛上「拖到文件夹上是挪……按住 ⌥ 是拷」的挪、拷两步都这样挂过）：读这些结果一律用 `expect.poll` 轮询它。
 */
async function contentOnDisk(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && Reflect.get(error, 'code') === MISSING_FILE) {
      return undefined;
    }
    throw error;
  }
}

async function openConnected(page: Page): Promise<FileTreePage> {
  const workbench = new FileTreePage(page, host);
  await workbench.connect();
  return workbench;
}

test('新开的卡没有文件夹：只有说明和「打开文件夹…」', async ({ page }) => {
  const workbench = await openConnected(page);
  const opened = await workbench.openTree();
  await expect(opened.card.getByText('没有打开文件夹')).toBeVisible();
  await expect(opened.card.getByRole('button', { name: '打开文件夹…' })).toBeVisible();
  await expect(opened.card.getByRole('button', { name: '刷新' })).toHaveCount(0);
});

test('打开文件夹：文件夹在前、名字按自然顺序，隐藏文件照样显示，.git 和 .DS_Store 不显示；标题是文件夹名', async ({
  page,
}) => {
  const folder = await makeProject('ordered');
  const workbench = await openConnected(page);
  const opened = await workbench.openTree(folder);
  await workbench.expectRows(opened, [
    'docs',
    'src',
    '.env',
    'file2.txt',
    'file10.txt',
    'logo.png',
    'README.md',
  ]);
  await expect(opened.card.getByTitle('换一个文件夹')).toHaveText('ordered');
  await expect(workbench.header(opened.cardId)).toContainText('ordered');
});

test('点文件夹展开、再点收起；键盘 → 展开、再 → 进第一项，← 回上一级、再 ← 收起', async ({
  page,
}) => {
  const folder = await makeProject('expand');
  const workbench = await openConnected(page);
  const opened = await workbench.openTree(folder);
  const src = workbench.row(opened, 'src');
  await src.click(WITHOUT_SCROLLING);
  await expect(src).toHaveAttribute('aria-expanded', 'true');
  await expect(workbench.row(opened, 'index.ts')).toBeVisible();
  await src.click(WITHOUT_SCROLLING);
  await expect(src).toHaveAttribute('aria-expanded', 'false');
  await expect(workbench.row(opened, 'index.ts')).toHaveCount(0);

  await workbench.focusWithoutScrolling(opened.tree);
  await page.keyboard.press('ArrowRight');
  await expect(src).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(workbench.row(opened, 'deep')).toHaveAttribute('data-cursor', 'false');
  await expect(workbench.row(opened, 'deep')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(src).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(src).toHaveAttribute('aria-expanded', 'false');
});

test('⌘ 点加选、⇧ 点连选，相邻的选中行连成一块', async ({ page }) => {
  const folder = await makeProject('select');
  const workbench = await openConnected(page);
  const opened = await workbench.openTree(folder);
  await workbench.row(opened, '.env').click({ ...WITHOUT_SCROLLING, modifiers: ['Meta'] });
  await workbench.row(opened, 'file10.txt').click({ ...WITHOUT_SCROLLING, modifiers: ['Shift'] });
  for (const name of ['.env', 'file2.txt', 'file10.txt']) {
    await expect(workbench.row(opened, name)).toHaveAttribute('aria-selected', 'true');
  }
  await expect(workbench.row(opened, 'file2.txt')).toHaveAttribute('data-join-previous', 'true');
  await expect(workbench.row(opened, 'file2.txt')).toHaveAttribute('data-join-next', 'true');
  await workbench.row(opened, 'README.md').click({ ...WITHOUT_SCROLLING, modifiers: ['Meta'] });
  await expect(workbench.row(opened, 'README.md')).toHaveAttribute('aria-selected', 'true');
  await expect(workbench.row(opened, 'logo.png')).toHaveAttribute('aria-selected', 'false');
});

test('点文件在看文件的卡里打开：文本照原样显示，不是文本的写明；再点别的文件进同一张卡', async ({
  page,
}) => {
  const folder = await makeProject('open-file');
  const workbench = await openConnected(page);
  const opened = await workbench.openTree(folder);
  await workbench.row(opened, 'README.md').click(WITHOUT_SCROLLING);
  await expect.poll(async () => (await workbench.textFileTabs()).length).toBe(1);
  const [readme] = await workbench.textFileTabs();
  const readmeCard = workbench.card(readme?.cardId ?? '');
  await expect(readmeCard.getByText('第二行')).toBeVisible();
  await expect(workbench.header(readme?.cardId ?? '')).toContainText('README.md');

  await workbench.row(opened, 'logo.png').click(WITHOUT_SCROLLING);
  await expect.poll(async () => (await workbench.textFileTabs()).length).toBe(2);
  const cards = new Set((await workbench.textFileTabs()).map((tab) => tab.cardId));
  expect(cards.size).toBe(1);
  await expect(readmeCard.getByText('不是文本文件，先不显示内容')).toBeVisible();
});

test('键盘打开：空格打开到看文件的卡，⇧↩ 在新卡片中打开', async ({ page }) => {
  const folder = await makeProject('keyboard-open');
  const workbench = await openConnected(page);
  const opened = await workbench.openTree(folder);
  await workbench.row(opened, 'file2.txt').click({ ...WITHOUT_SCROLLING, modifiers: ['Meta'] });
  await expect.poll(async () => (await workbench.textFileTabs()).length).toBe(0);
  await workbench.focusWithoutScrolling(opened.tree);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await workbench.textFileTabs()).length).toBe(1);
  await workbench.focusWithoutScrolling(opened.tree);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Shift+Enter');
  await expect.poll(async () => (await workbench.textFileTabs()).length).toBe(2);
  const cards = new Set((await workbench.textFileTabs()).map((tab) => tab.cardId));
  expect(cards.size).toBe(2);
});

test('超过 5 MB 的文件只显示前面一段，顶上写明', async ({ page }) => {
  const folder = join(host.userHome, 'huge-log');
  await mkdir(folder);
  await writeFile(join(folder, 'trace.log'), 'x'.repeat(BIG_TEXT_BYTES));
  const workbench = await openConnected(page);
  const opened = await workbench.openTree(folder);
  await workbench.row(opened, 'trace.log').click(WITHOUT_SCROLLING);
  await expect.poll(async () => (await workbench.textFileTabs()).length).toBe(1);
  const [log] = await workbench.textFileTabs();
  await expect(
    workbench.card(log?.cardId ?? '').getByText('文件太大，只显示了前面 5 MB'),
  ).toBeVisible();
});

test('滚进展开的文件夹里面时，它贴在树的顶上；点一下滚回它那一行', async ({ page }) => {
  const folder = join(host.userHome, 'sticky');
  await fillDirectory(join(folder, 'inner'), STICKY_FILES);
  const workbench = await openConnected(page);
  const opened = await workbench.openTree(folder);
  await workbench.row(opened, 'inner').click(WITHOUT_SCROLLING);
  await expect(workbench.row(opened, 'file-0.txt')).toBeVisible();
  await opened.tree.evaluate((element) => {
    element.scrollTop = 600;
  });
  const sticky = opened.tree.getByTestId(STICKY_TEST_ID);
  await expect(sticky).toHaveText('inner');
  await sticky.click(WITHOUT_SCROLLING);
  await expect.poll(() => opened.tree.evaluate((element) => element.scrollTop)).toBe(0);
});

test('⌘F 在整个文件夹里找：只留对上的和上级、命中的字标出来；Esc 退出时选中的那一项在树里展开上级、选中（需求 0078）', async ({
  page,
}) => {
  const folder = await makeProject('search');
  const workbench = await openConnected(page);
  const opened = await workbench.openTree(folder);
  await workbench.focusWithoutScrolling(opened.tree);
  await page.keyboard.press('Meta+F');
  const box = opened.card.getByRole('searchbox', { name: '在目录树里搜' });
  await expect(box).toBeFocused();
  await page.keyboard.type('index');
  await workbench.expectRows(opened, ['src', 'index.ts']);
  await expect(workbench.row(opened, 'index.ts').locator('mark')).toHaveText('index');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(workbench.row(opened, 'src')).toHaveAttribute('aria-expanded', 'true');
  await expect(workbench.row(opened, 'index.ts')).toHaveAttribute('aria-selected', 'true');
  await expect(workbench.row(opened, 'README.md')).toBeVisible();
});

test('搜不到时写明；点放大镜也能打开搜索，× 退出', async ({ page }) => {
  const folder = await makeProject('search-empty');
  const workbench = await openConnected(page);
  const opened = await workbench.openTree(folder);
  await opened.card.getByRole('button', { name: '在目录树里搜' }).click(WITHOUT_SCROLLING);
  await expect(opened.card.getByRole('searchbox')).toBeFocused();
  await page.keyboard.type('zzzz');
  await expect(opened.card.getByText('没有名字对得上的')).toBeVisible();
  await opened.card.getByRole('button', { name: '退出搜索' }).click(WITHOUT_SCROLLING);
  await expect(workbench.row(opened, 'README.md')).toBeVisible();
});

test('树里直接打字定位到名字开头对上的那一行（需求 0078）', async ({ page }) => {
  const folder = await makeProject('type-find');
  const workbench = await openConnected(page);
  const opened = await workbench.openTree(folder);
  await workbench.row(opened, 'docs').click({ ...WITHOUT_SCROLLING, modifiers: ['Meta'] });
  await workbench.focusWithoutScrolling(opened.tree);
  await page.keyboard.type('rea');
  await expect(workbench.row(opened, 'README.md')).toHaveAttribute('aria-selected', 'true');
});

test('页签菜单：没打开文件夹时只有「打开文件夹…」，打开了还有新建、撤销、搜、全部收起、刷新（需求 0078、0079、0083）', async ({
  page,
}) => {
  const workbench = await openConnected(page);
  const opened = await workbench.openTree();
  const ownItems = [
    '打开文件夹…',
    '新建文件…',
    '新建文件夹…',
    '撤销',
    '在目录树里搜',
    '全部收起',
    '刷新',
  ];
  const shownOwnItems = async () => {
    const grab = await workbench.grabPoint(opened.cardId);
    await workbench.page.mouse.click(grab.x, grab.y, { button: 'right' });
    const items = await page.getByRole('menu').getByRole('menuitem').allTextContents();
    await page.keyboard.press('Escape');
    return ownItems.filter((item) => items.some((text) => text.startsWith(item)));
  };
  expect(await shownOwnItems()).toEqual(['打开文件夹…']);
  await workbench.openFolder(opened, await makeProject('menu'));
  await expect(workbench.row(opened, 'README.md')).toBeVisible();
  expect(await shownOwnItems()).toEqual(ownItems);
});

test('右键一行出它的菜单、对着它描一圈线；重命名时先选中扩展名前面那一段，↩ 定下（需求 0079）', async ({
  page,
}) => {
  const folder = await makeProject('rename');
  const workbench = await openConnected(page);
  const opened = await workbench.openTree(folder);
  const readme = workbench.row(opened, 'README.md');
  await readme.click({ ...WITHOUT_SCROLLING, button: 'right' });
  const menu = page.getByRole('menu', { name: '「README.md」的操作' });
  await expect(menu.getByRole('menuitem')).toHaveText([
    /^打开/,
    /^在新卡片中打开/,
    /^新建文件…/,
    /^新建文件夹…/,
    /^剪切/,
    /^拷贝/,
    /^粘贴/,
    /^在访达中显示/,
    /^拷贝路径/,
    /^拷贝相对路径/,
    /^重命名…/,
    /^移到废纸篓/,
  ]);
  await expect(readme).toHaveAttribute('data-menu-target', 'true');
  await expect(readme).toHaveAttribute('aria-selected', 'true');
  await menu.getByRole('menuitem', { name: /^重命名…/ }).click(WITHOUT_SCROLLING);
  const nameBox = opened.tree.getByRole('textbox');
  await expect(nameBox).toBeFocused();
  await expect(nameBox).toHaveValue('README.md');
  const selected = await nameBox.evaluate((input: HTMLInputElement) => [
    input.selectionStart,
    input.selectionEnd,
  ]);
  expect(selected).toEqual([0, 'README'.length]);
  await page.keyboard.type('GUIDE');
  await page.keyboard.press('Enter');
  await expect(workbench.row(opened, 'GUIDE.md')).toHaveAttribute('aria-selected', 'true');
  await expect(workbench.row(opened, 'README.md')).toHaveCount(0);
  await expect.poll(() => contentOnDisk(join(folder, 'GUIDE.md'))).toContain('第二行');
});

test('右键「拷贝路径」「拷贝相对路径」、⌥⌘C、⌥⇧⌘C 都经模型写进系统剪贴板；浏览器不让写时树顶上说清楚（需求 0115）', async ({
  page,
  context,
}) => {
  await installClipboardProbe(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const folder = await realpath(await makeProject('copy-path'));
  const absolute = join(folder, 'README.md');
  const relative = 'README.md';
  const workbench = await openConnected(page);
  const opened = await workbench.openTree(folder);
  const readme = workbench.row(opened, 'README.md');
  const probe = page.locator('body');
  const copyFromMenu = async (item: RegExp): Promise<void> => {
    await readme.click({ ...WITHOUT_SCROLLING, button: 'right' });
    await page.getByRole('menuitem', { name: item }).click(WITHOUT_SCROLLING);
  };
  // 绝对、相对交替着拷：每一步写进去的都跟上一步不一样，哪个入口派错了 form 都看得出来
  await copyFromMenu(/^拷贝路径/);
  await expect(probe).toHaveAttribute('data-clipboard-written', absolute);
  // 写剪贴板赶在这次点击的任务里、激活还在时（命令的第一个 await 就是它）
  await expect(probe).toHaveAttribute('data-clipboard-active', 'true');
  await expect(probe).toHaveAttribute('data-clipboard-trusted-task', 'true');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(absolute);
  await copyFromMenu(/^拷贝相对路径/);
  await expect(probe).toHaveAttribute('data-clipboard-written', relative);
  await workbench.focusWithoutScrolling(opened.tree);
  await page.keyboard.press('Alt+Meta+C');
  await expect(probe).toHaveAttribute('data-clipboard-written', absolute);
  await page.keyboard.press('Alt+Shift+Meta+C');
  await expect(probe).toHaveAttribute('data-clipboard-written', relative);

  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: () => Promise.reject(new DOMException('测试平台拒绝', 'NotAllowedError')),
      },
    });
  });
  await copyFromMenu(/^拷贝路径/);
  await expect(opened.card.getByRole('alert')).toHaveText(/^没能拷贝路径：浏览器不让写剪贴板/);
});

test('在文件夹上右键新建文件：名字里写 a/b.md 中间的文件夹一起建，建好打开；⇧⌘N 新建文件夹，重名时说明、Esc 不建（需求 0079）', async ({
  page,
}) => {
  const folder = await makeProject('create');
  const workbench = await openConnected(page);
  const opened = await workbench.openTree(folder);
  await workbench.row(opened, 'docs').click({ ...WITHOUT_SCROLLING, button: 'right' });
  await page.getByRole('menuitem', { name: /^新建文件…/ }).click(WITHOUT_SCROLLING);
  const nameBox = opened.tree.getByRole('textbox');
  await expect(nameBox).toBeFocused();
  await page.keyboard.type('notes/today.md');
  await page.keyboard.press('Enter');
  await expect(workbench.row(opened, 'today.md')).toHaveAttribute('aria-selected', 'true');
  await expect(workbench.row(opened, 'notes')).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(async () => (await workbench.textFileTabs()).length).toBe(1);
  await expect.poll(() => contentOnDisk(join(folder, 'docs', 'notes', 'today.md'))).toBe('');

  await workbench.row(opened, 'README.md').click({ ...WITHOUT_SCROLLING, modifiers: ['Meta'] });
  await workbench.focusWithoutScrolling(opened.tree);
  await page.keyboard.press('Shift+Meta+N');
  await expect(nameBox).toBeFocused();
  await page.keyboard.type('src');
  await page.keyboard.press('Enter');
  await expect(opened.tree.getByRole('alert')).toHaveText('这里已经有同名的了');
  await page.keyboard.press('Escape');
  await expect(nameBox).toHaveCount(0);
  await expect(opened.tree).toBeFocused();
  await page.keyboard.press('Shift+Meta+N');
  await page.keyboard.type('assets');
  await page.keyboard.press('Enter');
  await expect(workbench.row(opened, 'assets')).toHaveAttribute('aria-selected', 'true');
});

test('⌘C ⌘V：粘回原文件夹叫「名字 副本」；粘到别的文件夹重名时问，保留两者（需求 0083）', async ({
  page,
}) => {
  const folder = await makeProject('copy-paste');
  await writeFile(join(folder, 'docs', 'README.md'), '旧的');
  const workbench = await openConnected(page);
  const opened = await workbench.openTree(folder);
  await workbench.row(opened, 'README.md').click({ ...WITHOUT_SCROLLING, modifiers: ['Meta'] });
  await workbench.focusWithoutScrolling(opened.tree);
  await page.keyboard.press('Meta+C');
  await page.keyboard.press('Meta+V');
  await expect(workbench.row(opened, 'README 副本.md')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => contentOnDisk(join(folder, 'README 副本.md'))).toContain('第二行');

  await workbench.row(opened, 'docs').click({ ...WITHOUT_SCROLLING, button: 'right' });
  await page.getByRole('menuitem', { name: /^粘贴/ }).click(WITHOUT_SCROLLING);
  const conflict = opened.card.getByRole('alertdialog');
  await expect(conflict).toContainText('「README.md」在这里已经有了');
  await conflict.getByRole('button', { name: '保留两者' }).click(WITHOUT_SCROLLING);
  await expect(workbench.row(opened, 'README 2.md')).toHaveAttribute('aria-selected', 'true');
  await expect(readFile(join(folder, 'docs', 'README.md'), 'utf8')).resolves.toBe('旧的');
});

test('⌘X ⌘V：剪切的行变淡，粘贴时挪过去；⌘Z 挪回来（需求 0083）', async ({ page }) => {
  const folder = await makeProject('cut-paste');
  const workbench = await openConnected(page);
  const opened = await workbench.openTree(folder);
  await workbench.row(opened, 'file2.txt').click({ ...WITHOUT_SCROLLING, modifiers: ['Meta'] });
  await workbench.focusWithoutScrolling(opened.tree);
  await page.keyboard.press('Meta+X');
  await expect(workbench.row(opened, 'file2.txt')).toHaveAttribute('data-cut', 'true');
  await workbench.row(opened, 'docs').click(WITHOUT_SCROLLING);
  await page.keyboard.press('Meta+V');
  await expect(workbench.row(opened, 'docs')).toHaveAttribute('aria-expanded', 'true');
  await expect(workbench.row(opened, 'file2.txt')).toHaveAttribute('aria-level', '2');
  await expect.poll(() => contentOnDisk(join(folder, 'docs', 'file2.txt'))).toBe('2');
  await page.keyboard.press('Meta+Z');
  await expect(workbench.row(opened, 'file2.txt')).toHaveAttribute('aria-level', '1');
  await expect.poll(() => contentOnDisk(join(folder, 'file2.txt'))).toBe('2');
});

test('拖到文件夹上是挪，停在收起的文件夹上自己展开；按住 ⌥ 是拷（需求 0083）', async ({ page }) => {
  const folder = await makeProject('drag');
  const workbench = await openConnected(page);
  const opened = await workbench.openTree(folder);
  const from = await workbench.centerOf(workbench.row(opened, 'file10.txt'));
  await workbench.liftAndMoveTo(from, await workbench.centerOf(workbench.row(opened, 'docs')));
  await expect(workbench.row(opened, 'docs')).toHaveAttribute('aria-expanded', 'true');
  await workbench.page.mouse.up();
  await expect.poll(() => contentOnDisk(join(folder, 'docs', 'file10.txt'))).toBe('10');
  await expect(workbench.row(opened, 'file10.txt')).toHaveAttribute('aria-level', '2');

  const readme = await workbench.centerOf(workbench.row(opened, 'README.md'));
  await workbench.liftAndMoveTo(readme, await workbench.centerOf(workbench.row(opened, 'src')));
  await page.keyboard.down('Alt');
  await workbench.page.mouse.up();
  await page.keyboard.up('Alt');
  await expect.poll(() => contentOnDisk(join(folder, 'src', 'README.md'))).toContain('第二行');
  await expect(readFile(join(folder, 'README.md'), 'utf8')).resolves.toContain('第二行');
});

/**
 * 读写目录树状态的用例各起一台装出厂插件的 host（它登记目录树的状态）：状态存在 host 上，共用一台会带着别的用例记下的东西。
 */
async function withStateHost(run: (stateHost: HostProcess) => Promise<void>): Promise<void> {
  test.setTimeout(HOST_START_TIMEOUT_MS + STATE_TEST_TIMEOUT_MS);
  const stateHost = await startPluginsHost();
  try {
    await run(stateHost);
  } finally {
    await stateHost.stop();
  }
}

/** host 上存着的一份目录树状态的值；还没写过时是 `undefined`（轮询时文件还没出来）。 */
async function storedState(stateHost: HostProcess, name: string): Promise<unknown> {
  const file = join(stateHost.home, 'state', FILES_PLUGIN, `${name}.json`);
  if (!existsSync(file)) {
    return undefined;
  }
  return storedStateSchema.parse(JSON.parse(await readFile(file, 'utf8'))).value;
}

test('没打开文件夹的卡列最近打开的文件夹，新的在前；点一下打开，× 从列表里去掉；存在 host 上，刷新页面后还在（需求 0087、0115）', async ({
  page,
}) => {
  await withStateHost(async (stateHost) => {
    const first = await makeProject('recent-a', stateHost);
    const second = await makeProject('recent-b', stateHost);
    const workbench = new FileTreePage(page, stateHost);
    await workbench.connect();
    const opened = await workbench.openTree(first);
    // 读出来（host 给了名字）才记进最近打开
    await expect(workbench.row(opened, 'README.md')).toBeVisible();
    await workbench.openFolder(opened, second);
    await expect(opened.card.getByTitle('换一个文件夹')).toHaveText('recent-b');
    const empty = await workbench.openTree();
    const recents = empty.card.getByRole('region', { name: '最近打开' });
    await expect(recents.getByRole('listitem')).toHaveText([/recent-b.*刚刚/, /recent-a.*刚刚/]);
    // 界面字号 16 时卡里放不下整个列表（需求 0103）
    await clickInView(recents.getByRole('button', { name: '从最近打开里去掉「recent-a」' }));
    await expect(recents.getByRole('listitem')).toHaveCount(1);
    await expect
      .poll(() => storedState(stateHost, 'recent-folders'))
      // macOS 的临时目录经 /var 链到 /private/var，host 记的是解析过的路径
      .toEqual([expect.objectContaining({ path: await realpath(second), name: 'recent-b' })]);

    await workbench.flushStorage();
    await page.reload();
    await workbench.connect();
    const reopened = await workbench.openTree();
    const kept = reopened.card.getByRole('region', { name: '最近打开' });
    await expect(kept.getByRole('listitem')).toHaveText([/recent-b/]);
    await kept.getByTitle(second).click(WITHOUT_SCROLLING);
    await expect(workbench.row(reopened, 'README.md')).toBeVisible();
    await expect(reopened.card.getByTitle('换一个文件夹')).toHaveText('recent-b');
  });
});

test('另一个窗口里打开了文件夹，这边空着的目录树卡跟着列出来（需求 0115）', async ({
  page,
  browser,
}) => {
  await withStateHost(async (stateHost) => {
    const folder = await makeProject('other-window', stateHost);
    const here = new FileTreePage(page, stateHost);
    await here.connect();
    const empty = await here.openTree();
    // 另一个窗口用自己的浏览器上下文：本地缓存不共用，列出来只能是经 host 推过来的
    const { baseURL } = test.info().project.use;
    const otherContext = await browser.newContext({
      ...(baseURL === undefined ? {} : { baseURL }),
      locale: ZH_CN,
    });
    try {
      const there = new FileTreePage(await otherContext.newPage(), stateHost);
      await there.connect();
      const opened = await there.openTree(folder);
      await expect(there.row(opened, 'README.md')).toBeVisible();
      const recents = empty.card.getByRole('region', { name: '最近打开' });
      await expect(recents.getByRole('listitem')).toHaveText([/other-window/]);
    } finally {
      await otherContext.close();
    }
  });
});

test('⌘P 在最近用的目录树卡的文件夹里按名字找文件：↩ 打开、在树里定位；再按 ⌘P 空着时列最近打开的，刷新页面后还在（需求 0092、0115）', async ({
  page,
}) => {
  await withStateHost(async (stateHost) => {
    const folder = await makeProject('quick-open', stateHost);
    const workbench = new FileTreePage(page, stateHost);
    await workbench.connect();
    const opened = await workbench.openTree(folder);
    await expect(workbench.row(opened, 'README.md')).toBeVisible();
    await workbench.focusWithoutScrolling(opened.tree);
    await page.keyboard.press('Meta+P');
    const box = page.getByRole('textbox', { name: '按名字找文件' });
    await expect(box).toBeFocused();
    await expect(page.getByText('在 quick-open 里找')).toBeVisible();
    await page.keyboard.type('index');
    const results = page.getByRole('listbox', { name: '按名字找文件' });
    await expect(results.getByRole('option')).toHaveText([/index\.ts\s*src/]);
    await page.keyboard.press('Enter');
    await expect(box).toHaveCount(0);
    await expect.poll(async () => (await workbench.textFileTabs()).length).toBe(1);
    await expect(workbench.row(opened, 'src')).toHaveAttribute('aria-expanded', 'true');
    await expect(workbench.row(opened, 'index.ts')).toHaveAttribute('aria-selected', 'true');

    await page.keyboard.press('Meta+P');
    await expect(results.getByRole('option')).toHaveText([/index\.ts.*最近打开/]);
    await page.keyboard.press('Escape');
    await expect(box).toHaveCount(0);

    await workbench.flushStorage();
    await page.reload();
    await workbench.connect();
    await expect(workbench.row(opened, 'README.md')).toBeVisible();
    await workbench.focusWithoutScrolling(opened.tree);
    await page.keyboard.press('Meta+P');
    await expect(results.getByRole('option')).toHaveText([/index\.ts.*最近打开/]);
  });
});

test('另一个窗口记下的最近打开的文件，新开的窗口头一回按 ⌘P 就列出来（需求 0115）', async ({
  page,
  browser,
}) => {
  await withStateHost(async (stateHost) => {
    const folder = await makeProject('fresh-window', stateHost);
    const first = new FileTreePage(page, stateHost);
    await first.connect();
    const opened = await first.openTree(folder);
    await first.row(opened, 'src').click(WITHOUT_SCROLLING);
    await first.row(opened, 'index.ts').click(WITHOUT_SCROLLING);
    await expect.poll(() => storedState(stateHost, 'recent-files')).toHaveLength(1);
    // 新窗口用自己的浏览器上下文：本地没留过这份状态，⌘P 头一回列的只能是 host 上的
    const { baseURL } = test.info().project.use;
    const otherContext = await browser.newContext({
      ...(baseURL === undefined ? {} : { baseURL }),
      locale: ZH_CN,
    });
    try {
      const otherPage = await otherContext.newPage();
      const second = new FileTreePage(otherPage, stateHost);
      await second.connect();
      const tree = await second.openTree(folder);
      await expect(second.row(tree, 'README.md')).toBeVisible();
      await second.focusWithoutScrolling(tree.tree);
      await otherPage.keyboard.press('Meta+P');
      const results = otherPage.getByRole('listbox', { name: '按名字找文件' });
      await expect(results.getByRole('option')).toHaveText([/index\.ts.*最近打开/]);
    } finally {
      await otherContext.close();
    }
  });
});

test('⌘P：还没有目录树卡打开文件夹时，弹层里写明先去打开一个（需求 0092）', async ({ page }) => {
  const workbench = await openConnected(page);
  const opened = await workbench.openTree();
  await workbench.focusWithoutScrolling(opened.card.getByRole('button', { name: '打开文件夹…' }));
  await page.keyboard.press('Meta+P');
  await expect(page.getByText('先在目录树卡里打开一个文件夹，⌘P 就在它里面找')).toBeVisible();
  await page.keyboard.press('Escape');
});

test('盘上加了、删了展开着的文件夹里的东西，树里跟着变', async ({ page }) => {
  const folder = await makeProject('watched');
  const workbench = await openConnected(page);
  const opened = await workbench.openTree(folder);
  await workbench.row(opened, 'docs').click(WITHOUT_SCROLLING);
  await expect(workbench.row(opened, 'docs')).toHaveAttribute('aria-expanded', 'true');
  await writeFile(join(folder, 'docs', 'guide.md'), '# 指南');
  await expect(workbench.row(opened, 'guide.md')).toBeVisible();
  await writeFile(join(folder, 'added.txt'), '');
  await expect(workbench.row(opened, 'added.txt')).toBeVisible();
  await rm(join(folder, 'docs', 'guide.md'));
  await expect(workbench.row(opened, 'guide.md')).toHaveCount(0);
});

test('打开的文件夹和展开着的文件夹存在页签里：刷新页面后照旧', async ({ page }) => {
  const folder = await makeProject('kept');
  const workbench = await openConnected(page);
  const opened = await workbench.openTree(folder);
  await workbench.row(opened, 'src').click(WITHOUT_SCROLLING);
  await expect(workbench.row(opened, 'index.ts')).toBeVisible();
  await workbench.flushStorage();
  await page.reload();
  await workbench.connect();
  await expect(workbench.row(opened, 'src')).toHaveAttribute('aria-expanded', 'true');
  await expect(workbench.row(opened, 'index.ts')).toBeVisible();
});

test('一万项的文件夹：第一屏马上出来，读完以后也只画看得见的几十行；滚到底看得到最后一项', async ({
  page,
}) => {
  test.setTimeout(BIG_FOLDER_TIMEOUT_MS);
  const folder = join(host.userHome, 'big');
  await fillDirectory(folder, BIG_FOLDER_SIZE);
  const workbench = await openConnected(page);
  const opened = await workbench.openTree(folder);
  await expect(opened.tree.getByRole('treeitem').first()).toBeVisible();
  expect(await opened.tree.getByRole('treeitem').count()).toBeLessThan(MAX_DRAWN_ROWS);
  await workbench.row(opened, 'file-0.txt').click(WITHOUT_SCROLLING);
  // 后面的页边读边补：读完以前 End 停在读到的最后一项，读完了才是整个文件夹的最后一项
  await expect
    .poll(async () => {
      await page.keyboard.press('End');
      return opened.tree.getByRole('treeitem', { selected: true }).textContent();
    })
    .toBe(BIG_FOLDER_LAST);
  expect(await opened.tree.getByRole('treeitem').count()).toBeLessThan(MAX_DRAWN_ROWS);
});
