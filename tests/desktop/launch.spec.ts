import { expect, test } from '@playwright/test';
import { devIconFile } from '@openatelier/desktop/app-icons';
import { DesktopUnderTest } from './desktop-app.ts';

const desktop = new DesktopUnderTest();

// 页面一打开就会往 IndexedDB 里写画布（需求 0004），所以数据目录用临时的，不碰开发版和正式版的
test.beforeEach(() => desktop.setUp());
test.afterEach(() => desktop.tearDown());

test('Mac 客户端起得来窗口，并执行了浏览器端页面里的脚本', async () => {
  const { app, window } = await desktop.launch();
  await expect(window).toHaveTitle('OpenAtelier');
  await desktop.quit(app);
});

test('开发版程序坞图标那张 PNG 主进程的 Electron 读得出来、1024 见方（需求 0234）', async () => {
  const { app } = await desktop.launch();
  const size = await app.evaluate(
    ({ nativeImage }, iconFile) => nativeImage.createFromPath(iconFile).getSize(),
    devIconFile(),
  );
  expect(size).toEqual({ width: 1024, height: 1024 });
  await desktop.quit(app);
});

test('同一个数据目录再开一个：后来的那个直接退出，先开的窗口还在（需求 0182）', async () => {
  const { app } = await desktop.launch();
  expect(await desktop.runAnotherInstance()).toBe(0);
  const windowCount = await app.evaluate(
    ({ BrowserWindow }) => BrowserWindow.getAllWindows().length,
  );
  expect(windowCount).toBe(1);
  await desktop.quit(app);
});

test('测试时窗口不显示、没拿系统焦点、不进程序坞，页面照常画、动画帧照常走（需求 0069）', async () => {
  const { app, window } = await desktop.launch();
  const shown = await app.evaluate(({ app: electronApp, BrowserWindow }) => {
    const [mainWindow] = BrowserWindow.getAllWindows();
    return {
      isVisible: mainWindow?.isVisible(),
      isFocused: mainWindow?.isFocused(),
      isDockVisible: electronApp.dock?.isVisible() ?? false,
    };
  });
  expect(shown).toEqual({ isVisible: false, isFocused: false, isDockVisible: false });
  // 卡片的过渡、画布的滚动都靠动画帧：不显示的窗口里页面也要算可见、动画帧照常走，等过渡的用例才等得到
  expect(await window.evaluate(() => document.visibilityState)).toBe('visible');
  const frames = await window.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let count = 0;
        const tick = (): void => {
          count += 1;
          if (count === 3) {
            resolve(count);
            return;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
  );
  expect(frames).toBe(3);
  await desktop.quit(app);
});
