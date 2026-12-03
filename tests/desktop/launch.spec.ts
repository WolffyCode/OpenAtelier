import { _electron as electron, expect, test } from '@playwright/test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const desktopRequire = createRequire(new URL('../../apps/desktop/package.json', import.meta.url));
// electron 包导出的是可执行文件的路径；第一次取时会下载二进制
const electronExecutable: string = desktopRequire('electron');
// Electron 只认目录或 .js 文件作入口，所以传 apps/desktop 目录，由它 package.json 的 main 指向 TS 源码
const desktopApp = fileURLToPath(new URL('../../apps/desktop/', import.meta.url));

test('Mac 客户端起得来窗口，并执行了浏览器端页面里的脚本', async () => {
  const app = await electron.launch({ executablePath: electronExecutable, args: [desktopApp] });
  const window = await app.firstWindow();
  await expect(window).toHaveTitle('OpenAtelier');
  await expect(window.locator('body')).toHaveAttribute('data-ready', 'true');
  await app.close();
});
