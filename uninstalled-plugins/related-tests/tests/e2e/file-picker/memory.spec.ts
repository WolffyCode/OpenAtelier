// 文件选择器记住的东西存在 host 上（需求 0116）：换一个全新的浏览器上下文（页面本地什么都没留）再打开，左栏列着上次选的、
// 看法和弹框大小照旧，同一种用法还停在上次那个目录；host 的状态文件里就是这些值
import { mkdir, readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { z, type PickOptions } from '@openatelier/sdk';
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

const PLUGIN_ID = 'openatelier.file-picker';
const REMEMBER_KEY = 'e2e-projects';
// 记的是占窗口宽、高的比例（需求 0220）
const SIZE = { width: 0.6, height: 0.55 };
const storedStateSchema = z.object({ value: z.unknown() });

let host: HostProcess;

test.use({ locale: 'zh-CN' });

test.beforeAll(async () => {
  test.setTimeout(HOST_START_TIMEOUT_MS);
  host = await startPickerHost();
});

test.afterAll(async () => {
  await host.stop();
});

/** host 上这个插件的一份状态文件里存的值；还没写过时是 `undefined`。 */
async function storedValue(name: string): Promise<unknown> {
  const file = join(host.home, 'state', PLUGIN_ID, `${name}.json`);
  try {
    return storedStateSchema.parse(JSON.parse(await readFile(file, 'utf8'))).value;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

async function dialogSize(page: Page): Promise<{ width: number; height: number }> {
  const box = await page.getByRole('dialog').boundingBox();
  if (box === null) {
    throw new Error('选择器没开着');
  }
  return { width: Math.round(box.width), height: Math.round(box.height) };
}

test('选过的目录、看法、大小存在 host 上：全新的浏览器上下文再打开，左栏列着它、看法大小照旧，同一种用法还停在那', async ({
  page,
  browser,
}) => {
  await mkdir(join(host.userHome, 'projects', 'alpha'), { recursive: true });
  await mkdir(join(host.userHome, 'projects', 'beta'));
  // macOS 的临时目录经 /var 链到 /private/var，host 回的是解析过的路径
  const projects = await realpath(join(host.userHome, 'projects'));
  const alpha = join(projects, 'alpha');
  const hostId = await connectHost(page, host);
  const plain: PickOptions = {
    hostId,
    mode: 'directory',
    title: '添加项目',
    confirmLabel: '添加',
    startPath: projects,
  };
  const remembered: PickOptions = { ...plain, rememberKey: REMEMBER_KEY };
  await startPick(page, remembered);
  await waitListed(page, projects);
  await dispatchPicker(page, 'enter', { path: alpha });
  await waitListed(page, alpha);
  await dispatchPicker(page, 'setView', { view: 'icons' });
  const defaultSize = await dialogSize(page);
  await dispatchPicker(page, 'setSize', { size: SIZE });
  // 量到的框比存下的大小多一圈边框：拿这一页量到的跟下一页比
  await expect.poll(() => dialogSize(page)).not.toEqual(defaultSize);
  const savedSize = await dialogSize(page);
  await dispatchPicker(page, 'confirm', {});
  expect((await pickResult(page))?.paths).toEqual([alpha]);
  await expect
    .poll(() => storedValue('last-directories'))
    .toEqual({ [hostId]: { [REMEMBER_KEY]: alpha } });
  await expect
    .poll(() => storedValue('recent-directories'))
    .toEqual({ [hostId]: [{ path: alpha, name: 'alpha' }] });
  await expect.poll(() => storedValue('preferences')).toMatchObject({ view: 'icons', size: SIZE });

  const fresh = await browser.newContext({ locale: 'zh-CN' });
  try {
    const second = await fresh.newPage();
    await connectHost(second, host);
    // 先开一个不带用法的：本地没留过，左栏和看法的值都是 host 上记着的（插件装上就订着，选择器打开前已经到了）
    await startPick(second, plain);
    await waitListed(second, projects);
    await expect
      .poll(async () => (await pickerState(second))?.recents)
      .toEqual([{ path: alpha, name: 'alpha' }]);
    expect((await pickerState(second))?.view).toBe('icons');
    await expect(
      second.getByRole('navigation').getByRole('button', { name: 'alpha' }),
    ).toBeVisible();
    expect(await dialogSize(second)).toEqual(savedSize);
    await dispatchPicker(second, 'cancel', {});
    expect(await pickResult(second)).toBeNull();

    await startPick(second, remembered);
    await waitListed(second, alpha);
  } finally {
    await fresh.close();
  }
});
