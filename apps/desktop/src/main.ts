import { app, BrowserWindow } from 'electron';
import { fileURLToPath } from 'node:url';

// 占位：做 Mac 客户端时改成用自定义 scheme 加载页面，并拉起、守护 host
const WEB_ENTRY = fileURLToPath(new URL('../../web/dist/index.html', import.meta.url));

async function openMainWindow(): Promise<void> {
  const mainWindow = new BrowserWindow({ title: 'OpenAtelier' });
  await mainWindow.loadFile(WEB_ENTRY);
}

// 不用顶层 await：模块求值要尽快结束，Playwright 的 Electron 驱动要等它结束才能接管
app
  .whenReady()
  .then(openMainWindow)
  .catch((error: unknown) => {
    console.error('主窗口没能打开', error);
    app.exit(1);
  });
