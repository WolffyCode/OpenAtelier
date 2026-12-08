// 文件选择器连真 host（需求 0035「端到端」）：经测试钩子起选择器、进到临时目录下建好的子目录、确认，拿到的路径一致。
// 拿它调 workspaces.open 要内部引擎，那一半在主链路验收里（tests/chain/conversation-chain.test.ts）。
// Mac 上每一行是 host 从系统取来的真实图标（需求 0070）
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { HostProcess } from '@openatelier/testkit/node';
import { connectHost } from '@openatelier/testkit/e2e';
import {
  dispatchPicker,
  HOST_START_TIMEOUT_MS,
  pickerState,
  pickResult,
  startPick,
  startPickerHost,
  waitListed,
} from './picker-page.ts';

let host: HostProcess;

const PNG_URL_PREFIX = 'data:image/png;base64,';
// 列表一行的小图标：16 点，host 按两倍像素画
const SMALL_ICON_PIXELS = 32;

// 断言按中文界面写：弹层的无障碍名按页面语言取调用方给的待翻译文字
test.use({ locale: 'zh-CN' });

test.beforeAll(async () => {
  test.setTimeout(HOST_START_TIMEOUT_MS);
  host = await startPickerHost();
});

test.afterAll(async () => {
  await host.stop();
});

test('连真 host：起选择器、进到建好的子目录、确认，拿到的就是那个目录', async ({ page }) => {
  const projects = join(host.userHome, 'projects');
  await mkdir(join(projects, 'alpha', 'inner'), { recursive: true });
  await mkdir(join(projects, 'beta'));
  const hostId = await connectHost(page, host);
  // macOS 的临时目录经 /var 链到 /private/var，host 回的是解析过的路径
  const startPath = await realpath(projects);

  await startPick(page, {
    hostId,
    mode: 'directory',
    title: { 'zh-CN': '添加项目', en: 'Add project' },
    confirmLabel: '添加',
    startPath,
  });
  const listed = await waitListed(page, startPath);
  expect(listed.rows.map((row) => row.entry.name)).toEqual(['alpha', 'beta']);
  await expect(page.getByRole('dialog', { name: '添加项目' })).toBeVisible();
  await expect(page.getByRole('option', { name: 'alpha' })).toBeVisible();

  const alpha = listed.rows.find((row) => row.entry.name === 'alpha');
  await dispatchPicker(page, 'enter', { path: alpha?.entry.path });
  const inside = await waitListed(page, await realpath(join(projects, 'alpha')));
  expect(inside.rows.map((row) => row.entry.name)).toEqual(['inner']);
  await dispatchPicker(page, 'confirm', {});

  const result = await pickResult(page);
  expect(result?.hostId).toBe(hostId);
  expect(result?.paths).toHaveLength(1);
  expect(await realpath(result?.paths[0] ?? '')).toBe(await realpath(join(projects, 'alpha')));
  expect(await pickerState(page)).toBeUndefined();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('连真 host，Mac 上：每一行是系统给的真实图标，文件夹和文件各是各的图（需求 0070）', async ({
  page,
}) => {
  test.skip(process.platform !== 'darwin', '只有 Mac 的 host 给得了图标');
  const folder = join(host.userHome, 'icons');
  await mkdir(join(folder, 'docs'), { recursive: true });
  await writeFile(join(folder, 'notes.txt'), 'x');
  const hostId = await connectHost(page, host);
  const startPath = await realpath(folder);

  await startPick(page, {
    hostId,
    mode: 'file',
    title: { 'zh-CN': '选文件', en: 'Choose a file' },
    confirmLabel: '选择',
    startPath,
  });
  await waitListed(page, startPath);
  const images = page.getByRole('dialog', { name: '选文件' }).locator('[role="option"] img');
  await expect(images).toHaveCount(2);
  const drawn = await images.evaluateAll((all) =>
    all.map((image) => ({
      source: image.getAttribute('src') ?? '',
      width: image instanceof HTMLImageElement ? image.naturalWidth : 0,
    })),
  );
  expect(drawn.every(({ source }) => source.startsWith(PNG_URL_PREFIX))).toBe(true);
  expect(drawn.map(({ width }) => width)).toEqual([SMALL_ICON_PIXELS, SMALL_ICON_PIXELS]);
  expect(new Set(drawn.map(({ source }) => source)).size).toBe(2);
});
