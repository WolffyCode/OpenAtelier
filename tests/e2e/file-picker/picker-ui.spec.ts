// 文件选择器的真界面连真 host（需求 0042）：用鼠标和键盘在三种看法里走，看到的是真实目录，交出去的路径一致
import { chmod, mkdir, realpath, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { PickOptions } from '@openatelier/sdk';
import type { HostProcess } from '@openatelier/testkit/node';
import {
  connectHost,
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

test.beforeAll(async () => {
  test.setTimeout(HOST_START_TIMEOUT_MS);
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

test.afterAll(async () => {
  await chmod(join(projects, 'locked'), OPEN_MODE);
  await host.stop();
});

function option(page: Page, name: string) {
  return page.getByRole('option', { name, exact: true });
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

test('新建文件夹：⌘⇧N 起名字、↩ 建，硬盘上真的多了这个目录', async ({ page }) => {
  await openPicker(page, { allowCreateFolder: true });
  await page.keyboard.press('Meta+Shift+N');
  const name = page.getByRole('textbox', { name: '新文件夹的名字' });
  await expect(name).toHaveValue('未命名文件夹');
  await page.keyboard.type('gamma');
  await page.keyboard.press('Enter');
  await expect(page.getByText('已新建「gamma」')).toBeVisible();
  await expect(option(page, 'gamma')).toHaveAttribute('aria-selected', 'true');
  expect((await stat(join(projects, 'gamma'))).isDirectory()).toBe(true);
});
