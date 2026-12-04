import { expect, test } from '@playwright/test';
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
