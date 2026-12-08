// 文件选择器的真界面连真 host（需求 0042）：用鼠标和键盘在三种看法里走，看到的是真实目录，交出去的路径一致
import { chmod, mkdir, realpath, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { PickOptions } from '@openatelier/sdk';
import type { HostProcess } from '@openatelier/testkit/node';
import { installPointerLog, SyncedMouse } from '../canvas-shell/synced-mouse.ts';
import { installClipboardProbe } from '../clipboard-page.ts';
import { connectHost } from '@openatelier/testkit/e2e';
import {
  HOST_START_TIMEOUT_MS,
  pickResult,
  startPick,
  startPickerHost,
  waitListed,
} from './picker-page.ts';

// 点、双击都不让 Playwright 替用户滚动（docs/testing.md「测试纪律」）
const WITHOUT_SCROLLING = { scroll: 'none' } as const;
const LOCKED_MODE = 0o000;
const OPEN_MODE = 0o755;

let host: HostProcess;
let projects: string;

test.use({ locale: 'zh-CN' });

// 每条用例起自己的 host：选择器记住的看法、大小、停在哪存在 host 上（需求 0116），共用一台就会带着上一条换的看法
test.beforeEach(async () => {
  const testInfo = test.info();
  testInfo.setTimeout(testInfo.timeout + HOST_START_TIMEOUT_MS);
  host = await startPickerHost();
  const directory = join(host.userHome, 'projects');
  await mkdir(join(directory, 'alpha', 'inner'), { recursive: true });
  await mkdir(join(directory, 'beta'));
  await mkdir(join(directory, 'locked'));
  await writeFile(join(directory, 'notes.md'), '# notes');
  await writeFile(join(directory, '.env'), 'SECRET=1');
  await chmod(join(directory, 'locked'), LOCKED_MODE);
  // macOS 的临时目录经 /var 链到 /private/var，host 回的是解析过的路径
  projects = await realpath(directory);
});

test.afterEach(async () => {
  await chmod(join(projects, 'locked'), OPEN_MODE);
  await host.stop();
});

function option(page: Page, name: string) {
  return page.getByRole('option', { name, exact: true });
}

const RESIZE_TITLE = '拖动改大小，双击回到默认大小';
const DRAG = { x: 60, y: 40 };
// 弹框在窗口正中：拖右下角时两边一起长
const CENTERED_GROWTH = 2;

async function dialogSize(page: Page): Promise<{ width: number; height: number }> {
  const box = await page.getByRole('dialog').boundingBox();
  if (box === null) {
    throw new Error('选择器没开着');
  }
  return { width: Math.round(box.width), height: Math.round(box.height) };
}

async function openPicker(page: Page, extra: Partial<PickOptions> = {}): Promise<string> {
  const hostId = await connectHost(page, host);
  await startPick(page, {
    hostId,
    mode: 'directory',
    title: { 'zh-CN': '添加项目', en: 'Add project' },
    confirmLabel: '添加项目',
    startPath: projects,
    ...extra,
  });
  await waitListed(page, projects);
  return hostId;
}

test('列表里双击进目录、⌘↑ 回来；⌘1 ⌘3 换看法，分栏里 → 进下一列；点主按钮拿到选中的目录', async ({
  page,
}) => {
  const hostId = await openPicker(page);
  await expect(option(page, 'alpha')).toBeVisible();
  await expect(option(page, '.env')).toHaveCount(0);
  await expect(page.getByText('4 项（另有 1 个隐藏）')).toBeVisible();

  await option(page, 'alpha').dblclick(WITHOUT_SCROLLING);
  await waitListed(page, join(projects, 'alpha'));
  await expect(option(page, 'inner')).toBeVisible();
  await page.keyboard.press('Meta+ArrowUp');
  await waitListed(page, projects);
  await expect(option(page, 'alpha')).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('Meta+1');
  await expect(page.getByRole('button', { name: '图标' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Meta+3');
  const alphaColumn = page.getByRole('listbox', { name: join(projects, 'alpha') });
  await expect(alphaColumn.getByRole('option', { name: 'inner', exact: true })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(option(page, 'inner')).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('button', { name: '添加项目', exact: true }).click(WITHOUT_SCROLLING);
  const result = await pickResult(page);
  expect(result).toEqual({ hostId, paths: [join(projects, 'alpha', 'inner')] });
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('拖右下角改大小：两边一起长；关掉再打开还是这么大，双击右下角回到默认大小（需求 0060）', async ({
  page,
}) => {
  await installPointerLog(page);
  const mouse = new SyncedMouse(page);
  const hostId = await openPicker(page);
  const before = await dialogSize(page);
  const corner = page.getByTitle(RESIZE_TITLE);
  const handle = await corner.boundingBox();
  if (handle === null) {
    throw new Error('右下角的把手没画出来');
  }
  const start = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
  await mouse.move(start.x, start.y);
  await mouse.down();
  await mouse.move(start.x + DRAG.x, start.y + DRAG.y, { steps: 5 });
  await mouse.up();
  const grown = {
    width: before.width + DRAG.x * CENTERED_GROWTH,
    height: before.height + DRAG.y * CENTERED_GROWTH,
  };
  expect(await dialogSize(page)).toEqual(grown);

  await page.keyboard.press('Escape');
  expect(await pickResult(page)).toBeNull();
  await startPick(page, {
    hostId,
    mode: 'directory',
    title: '添加项目',
    confirmLabel: '添加项目',
    startPath: projects,
  });
  await waitListed(page, projects);
  expect(await dialogSize(page)).toEqual(grown);

  await corner.dblclick(WITHOUT_SCROLLING);
  await expect.poll(() => dialogSize(page)).toEqual(before);
});

test('没权限的目录带锁：双击只提示，选中它主按钮不可点、底栏写原因', async ({ page }) => {
  await openPicker(page);
  await page.keyboard.press('Meta+2');
  await option(page, 'locked').dblclick(WITHOUT_SCROLLING);
  await expect(page.getByText('没有权限读取「locked」')).toBeVisible();
  await expect(page.getByRole('button', { name: '添加项目', exact: true })).toBeDisabled();
  await expect(page.getByText('没有权限读取 locked，不能选')).toBeVisible();
});

test('⌘F 搜索：按键筛当前目录，Esc 先清空再回到列表，再按才关掉', async ({ page }) => {
  await openPicker(page);
  await page.keyboard.press('Meta+2');
  await page.keyboard.press('Meta+F');
  await expect(page.getByRole('searchbox', { name: '搜索' })).toBeFocused();
  await page.keyboard.type('alp');
  await expect(option(page, 'beta')).toHaveCount(0);
  await expect(option(page, 'alpha')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(option(page, 'beta')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await pickResult(page)).toBeNull();
});

test('打路径：Tab 补全、↩ 进去；⌘⇧G 填上当前目录', async ({ page }) => {
  await openPicker(page);
  await page.keyboard.press('Meta+F');
  const search = page.getByRole('searchbox', { name: '搜索' });
  await page.keyboard.type(`${projects}/al`);
  await page.keyboard.press('Tab');
  await expect(search).toHaveValue(`${projects}/alpha/`);
  await expect(page.getByRole('option', { name: 'inner', exact: true })).toBeVisible();
  await page.keyboard.press('Enter');
  await waitListed(page, join(projects, 'alpha'));
  await page.keyboard.press('Meta+Shift+G');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue(new RegExp(`alpha/$`));
});

const RIGHT_BUTTON = 'right';

function nameBox(page: Page) {
  return page.getByRole('textbox', { name: '名字' });
}

// 一项的无障碍名后面还带着它的快捷键：名字后面接着键或者到头才算
function menuItem(page: Page, name: string) {
  return page.getByRole('menuitem', { name: new RegExp(`^${name}\\s*([⌃⌥⇧⌘].*)?$`, 'u') });
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    // stat 失败就是不在了（这里的路径都在临时目录里，没有别的原因）
    return false;
  }
}

/** 在目录内容下面的空白处点右键：几行内容下面都是空的。 */
async function rightClickBlank(page: Page): Promise<void> {
  const content = page.getByRole('listbox', { name: '目录内容' });
  const box = await content.boundingBox();
  if (box === null) {
    throw new Error('目录内容没画出来');
  }
  await content.click({
    ...WITHOUT_SCROLLING,
    button: RIGHT_BUTTON,
    position: { x: box.width / 2, y: box.height - 20 },
  });
}

test('新建文件夹：⌘⇧N 起名字、↩ 建，硬盘上真的多了这个目录；底栏没有「新建文件夹」按钮', async ({
  page,
}) => {
  await openPicker(page);
  await expect(page.getByRole('button', { name: '新建文件夹' })).toHaveCount(0);
  await page.keyboard.press('Meta+Shift+N');
  await expect(nameBox(page)).toHaveValue('未命名文件夹');
  await page.keyboard.type('gamma');
  await page.keyboard.press('Enter');
  await expect(page.getByText('已新建「gamma」')).toBeVisible();
  await expect(option(page, 'gamma')).toHaveAttribute('aria-selected', 'true');
  expect((await stat(join(projects, 'gamma'))).isDirectory()).toBe(true);
});

test('右键空白处「新建 ▸ Markdown」建出空文件；右键它「重命名…」，硬盘上跟着改名', async ({
  page,
}) => {
  await openPicker(page, { mode: 'file' });
  await rightClickBlank(page);
  await menuItem(page, '新建').hover(WITHOUT_SCROLLING);
  await menuItem(page, 'Markdown（.md）').click(WITHOUT_SCROLLING);
  await expect(nameBox(page)).toHaveValue('未命名.md');
  await page.keyboard.type('plan');
  await page.keyboard.press('Enter');
  await expect(page.getByText('已新建「plan.md」')).toBeVisible();
  expect((await stat(join(projects, 'plan.md'))).size).toBe(0);

  await option(page, 'plan.md').click({ ...WITHOUT_SCROLLING, button: RIGHT_BUTTON });
  await menuItem(page, '重命名…').click(WITHOUT_SCROLLING);
  await expect(nameBox(page)).toHaveValue('plan.md');
  await page.keyboard.type('roadmap');
  await page.keyboard.press('Enter');
  await expect(page.getByText('已改名为「roadmap.md」')).toBeVisible();
  await expect(option(page, 'roadmap.md')).toHaveAttribute('aria-selected', 'true');
  expect(await pathExists(join(projects, 'roadmap.md'))).toBe(true);
  expect(await pathExists(join(projects, 'plan.md'))).toBe(false);
});

test('⌘C 拷贝、进另一个目录 ⌘V：盘上多一份；再贴一次重名，选「保留两者」多出「名字 2」', async ({
  page,
}) => {
  await openPicker(page);
  await option(page, 'beta').click(WITHOUT_SCROLLING);
  await page.keyboard.press('Meta+C');
  await option(page, 'alpha').dblclick(WITHOUT_SCROLLING);
  await waitListed(page, join(projects, 'alpha'));
  await page.keyboard.press('Meta+V');
  await expect(page.getByText('已粘贴 1 项')).toBeVisible();
  await expect(option(page, 'beta')).toHaveAttribute('aria-selected', 'true');
  expect((await stat(join(projects, 'alpha', 'beta'))).isDirectory()).toBe(true);
  expect(await pathExists(join(projects, 'beta'))).toBe(true);

  await page.keyboard.press('Meta+V');
  await expect(page.getByRole('alertdialog', { name: '这里已经有「beta」了' })).toBeVisible();
  await page.getByRole('button', { name: '保留两者' }).click(WITHOUT_SCROLLING);
  await expect(option(page, 'beta 2')).toBeVisible();
  expect((await stat(join(projects, 'alpha', 'beta 2'))).isDirectory()).toBe(true);
});

test('没有立即删除（需求 0071）：右键菜单里只有「移到废纸篓」；⌥⌘⌫ 不动盘上的东西', async ({
  page,
}) => {
  await mkdir(join(projects, 'kept', 'inside'), { recursive: true });
  await openPicker(page);
  await option(page, 'kept').click({ ...WITHOUT_SCROLLING, button: RIGHT_BUTTON });
  await expect(menuItem(page, '移到废纸篓')).toBeVisible();
  await expect(menuItem(page, '立即删除…')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await option(page, 'kept').click(WITHOUT_SCROLLING);
  await page.keyboard.press('Meta+Alt+Backspace');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(option(page, 'kept')).toBeVisible();
  expect(await pathExists(join(projects, 'kept', 'inside'))).toBe(true);
});

test('右键「拷贝路径」：经模型命令写进系统剪贴板，就是这一项的完整路径，写在这次点击的任务里（需求 0116）', async ({
  page,
  context,
  browserName,
}) => {
  if (browserName === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  }
  await installClipboardProbe(page);
  await openPicker(page);
  const alpha = join(projects, 'alpha');
  await option(page, 'alpha').click({ ...WITHOUT_SCROLLING, button: RIGHT_BUTTON });
  await menuItem(page, '拷贝路径').click(WITHOUT_SCROLLING);
  await expect(page.getByText('已拷贝路径')).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-clipboard-written', alpha);
  await expect(page.locator('body')).toHaveAttribute('data-clipboard-trusted-task', 'true');
  // WebKit 不能自动授予读剪贴板的权限：写进去的由上面的原生写入记录核对
  if (browserName === 'chromium') {
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(alpha);
  }
});

test('系统不让写剪贴板：提示路径没拷进剪贴板，不假报成功（需求 0116）', async ({ page }) => {
  await openPicker(page);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: () => Promise.reject(new DOMException('测试平台拒绝', 'NotAllowedError')),
      },
    });
  });
  await option(page, 'alpha').click({ ...WITHOUT_SCROLLING, button: RIGHT_BUTTON });
  await menuItem(page, '拷贝路径').click(WITHOUT_SCROLLING);
  await expect(page.getByText('路径没拷进剪贴板')).toBeVisible();
  await expect(page.getByText('已拷贝路径')).toHaveCount(0);
});
