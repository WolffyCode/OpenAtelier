// Mac 客户端的窗口底色跟着外观走（需求 0103）：页面贴完外观把外框色交给主进程，主进程换底色、记进自己的数据目录
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type ElectronApplication } from '@playwright/test';
import { DESKTOP_DATA_DIRECTORY, DesktopUnderTest } from './desktop-app.ts';

const desktop = new DesktopUnderTest();

test.beforeEach(() => desktop.setUp());
test.afterEach(() => desktop.tearDown());

// 拉起 host，机器忙时要十几秒
const HOST_WAIT = { timeout: 60_000 };
// 两套内置主题的外框色（packages/client-core/src/appearance/themes/）
const LIGHT_CHROME = '#f6f8fa';
const DARK_CHROME = '#21252b';
const LIGHT_THEME_ID = 'openatelier.core/light';
const DARK_THEME_ID = 'openatelier.core/dark';

function appearanceFile(): string {
  return join(desktop.home, 'config', 'appearance.json');
}

async function writeTheme(theme: string): Promise<void> {
  await mkdir(join(desktop.home, 'config'), { recursive: true });
  await writeFile(appearanceFile(), JSON.stringify({ theme }));
}

function backgroundOf(app: ElectronApplication): Promise<string | undefined> {
  return app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.getBackgroundColor().toLowerCase(),
  );
}

async function rememberedBackground(): Promise<unknown> {
  const file = join(desktop.home, DESKTOP_DATA_DIRECTORY, 'window-background.json');
  return JSON.parse(await readFile(file, 'utf8'));
}

test('窗口底色跟着外框色走，换主题跟着换，记进 Mac 客户端自己的数据目录', async () => {
  await writeTheme(LIGHT_THEME_ID);
  const { app, window } = await desktop.launchWithTestHook();
  await expect
    .poll(
      () => window.evaluate(() => globalThis.openatelierTest?.hosts.list()[0]?.state),
      HOST_WAIT,
    )
    .toBe('online');
  await expect.poll(() => backgroundOf(app)).toBe(LIGHT_CHROME);
  await expect.poll(rememberedBackground).toEqual({ color: LIGHT_CHROME });

  await writeTheme(DARK_THEME_ID);
  await expect.poll(() => backgroundOf(app)).toBe(DARK_CHROME);
  await expect.poll(rememberedBackground).toEqual({ color: DARK_CHROME });
  await desktop.quit(app);
});
