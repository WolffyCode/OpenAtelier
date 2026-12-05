import {
  FLUSH_TIMEOUT_MS,
  isFullScreenShortcut,
  PREPARE_TO_CLOSE,
} from '@openatelier/web/desktop-bridge';
import { app, BrowserWindow, net, protocol } from 'electron';
import { join, relative, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 页面从注册成 standard、secure 的自定义 scheme 加载：非 standard 的 scheme（包括 file://）用不了
// IndexedDB，也拿不到 navigator.locks 这类只在安全上下文里有的能力。以后还要拉起、守护 host
const SCHEME = 'openatelier';
const PAGE_URL = `${SCHEME}://app/index.html`;
const WEB_ROOT = fileURLToPath(new URL('../../web/dist/', import.meta.url));
const DEV_APP_NAME = 'OpenAtelier Dev';
// 测试时 OPENATELIER_HOME 指到临时目录，Mac 客户端自己的数据放在它下面这个子目录里
const DESKTOP_DATA_DIRECTORY = 'desktop';
const NOT_FOUND = 404;
// 不要系统标题栏，红绿灯浮在页面的顶栏里。titleBarOverlay 打开 Web 标准的 Window Controls Overlay：
// 页面的 CSS 从 env(titlebar-area-x) 知道红绿灯占到哪，画布名从它右边开始；全屏时红绿灯藏起来，它跟着变成 0。
// 浮层的高跟页面顶栏一样是 40，红绿灯才在顶栏里上下居中（需求 0011、0012）
const TITLEBAR_HEIGHT = 40;
// 红灯（14 像素）的圆心在 x=24，跟窄条图标一条竖线；页面顶栏的画布名按这个位置从 89 开始，
// 改它要一起改 packages/workbench/src/titlebar/titlebar.module.css（需求 0012）
const TRAFFIC_LIGHTS_LEFT = 17;
// 红绿灯 14 像素见方（macOS 26 实测），在顶上那条里上下居中；开了浮层高度 Electron 也不会替我们居中
const TRAFFIC_LIGHTS_TOP = 13;

/** 数据目录：测试时在 OPENATELIER_HOME 下；没打包的开发版用自己的名字和目录，不跟正式版混。 */
function chooseDataDirectory(): void {
  const home = process.env.OPENATELIER_HOME;
  if (home !== undefined && home !== '') {
    app.setPath('userData', join(home, DESKTOP_DATA_DIRECTORY));
    return;
  }
  if (!app.isPackaged) {
    app.setName(DEV_APP_NAME);
    app.setPath('userData', join(app.getPath('appData'), DEV_APP_NAME));
  }
}

// 这两样都只能在应用 ready 之前做
protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);
chooseDataDirectory();

/** 把 `openatelier://app/<路径>` 映射到浏览器端构建产物里的文件；出了产物目录的一律 404。 */
function servePage(request: Request): Promise<Response> | Response {
  const { pathname } = new URL(request.url);
  const file = resolve(WEB_ROOT, `.${decodeURIComponent(pathname)}`);
  const isInsideRoot = !relative(WEB_ROOT, file).startsWith('..');
  if (!isInsideRoot) {
    return new Response(null, { status: NOT_FOUND });
  }
  return net.fetch(pathToFileURL(file).toString());
}

/** 让页面把还没写的改动写进存储：等页面回复，最多等 {@link FLUSH_TIMEOUT_MS}。 */
async function prepareToClose(window: BrowserWindow): Promise<void> {
  const flushed = window.webContents
    .executeJavaScript(`globalThis.${PREPARE_TO_CLOSE}?.()`, true)
    .then(
      () => undefined,
      (error: unknown) => console.error('页面没能在关闭前写完改动', error),
    );
  await Promise.race([flushed, delay(FLUSH_TIMEOUT_MS)]);
}

const openWindows = new Set<BrowserWindow>();
const preparedWindows = new WeakSet<BrowserWindow>();
let isQuitPrepared = false;

// 关窗口时先拦住，等页面写完再真的关
function closeAfterFlush(window: BrowserWindow): void {
  openWindows.add(window);
  window.on('closed', () => openWindows.delete(window));
  window.on('close', (event) => {
    if (preparedWindows.has(window) || window.webContents.isDestroyed()) {
      return;
    }
    event.preventDefault();
    void prepareToClose(window).then(() => {
      preparedWindows.add(window);
      window.close();
    });
  });
}

// 全屏键在页面之前截下，直接切原生全屏（需求 0025），理由见 isFullScreenShortcut
function toggleFullScreenOnShortcut(window: BrowserWindow): void {
  window.webContents.on('before-input-event', (event, input) => {
    const heldModifiers = new Map([
      ['Meta', input.meta],
      ['Control', input.control],
      ['Alt', input.alt],
      ['Shift', input.shift],
    ]);
    const press = {
      key: input.key,
      code: input.code,
      getModifierState: (modifier: string) => heldModifiers.get(modifier) === true,
    };
    const isShortcut =
      input.type === 'keyDown' && !input.isComposing && isFullScreenShortcut(press);
    if (!isShortcut) {
      return;
    }
    event.preventDefault();
    window.setFullScreen(!window.isFullScreen());
  });
}

async function openMainWindow(): Promise<void> {
  protocol.handle(SCHEME, servePage);
  const mainWindow = new BrowserWindow({
    title: 'OpenAtelier',
    titleBarStyle: 'hidden',
    titleBarOverlay: { height: TITLEBAR_HEIGHT },
    trafficLightPosition: { x: TRAFFIC_LIGHTS_LEFT, y: TRAFFIC_LIGHTS_TOP },
  });
  closeAfterFlush(mainWindow);
  toggleFullScreenOnShortcut(mainWindow);
  await mainWindow.loadURL(PAGE_URL);
}

// 退出应用时先让所有窗口写完，再真的退出
app.on('before-quit', (event) => {
  if (isQuitPrepared) {
    return;
  }
  event.preventDefault();
  const closing = [...openWindows];
  void Promise.all(closing.map((window) => prepareToClose(window))).then(() => {
    closing.forEach((window) => preparedWindows.add(window));
    isQuitPrepared = true;
    app.quit();
  });
});

// 不用顶层 await：模块求值要尽快结束，Playwright 的 Electron 驱动要等它结束才能接管
app
  .whenReady()
  .then(openMainWindow)
  .catch((error: unknown) => {
    console.error('主窗口没能打开', error);
    app.exit(1);
  });
