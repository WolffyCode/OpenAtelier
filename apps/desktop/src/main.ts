import {
  APP_INFO_FILE,
  FLUSH_TIMEOUT_MS,
  isAppMenuShortcut,
  isFullScreenShortcut,
  parseAppBuildInfo,
  parseAppMenuCommands,
  parseBackgroundColor,
  parseShortcutOverrides,
  PREPARE_TO_CLOSE,
  type AppMenuCommand,
} from '@openatelier/web/desktop-bridge';
import {
  HOST_ENTRY,
  type HostAppUpdate,
  LocalHost,
  reportUiSuspect,
} from '@openatelier/host/launcher';
import { appRequirementOf } from '@openatelier/host-core/app-update-install';
import {
  RELEASE_SITE_URL,
  RELEASES_PAGE_URL,
  willClearCanvas,
  type UiSuspectRequest,
} from '@openatelier/protocol';
import type { Locale } from '@openatelier/sdk';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  net,
  protocol,
  session,
  shell,
} from 'electron';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  appMenuTemplate,
  menuLocaleOf,
  SWAP_BACK_CONFIRM,
  swapBackDialogOf,
  swapBackRefusedDialogOf,
  restartDialogOf,
  RESTART_CONFIRM,
} from './app-menu.ts';
import { isAppPage, PAGE_URL, SCHEME } from './app-page.ts';
import { createAppProtocolHandler } from './app-protocol.ts';
import {
  launchRelay,
  prepareInstall,
  prepareSwapBack,
  decideInstall,
  DEV_BUILD_REFUSAL,
  type InstallDecision,
  type RelayPlan,
  type RunningApp,
} from './app-update-install.ts';
import { devIconFile } from './app-icons.ts';
import { isPageReloadStart, PAGE_RELOAD_FALLBACK_MS, suspectActionOf } from './canvas-suspect.ts';
import { FirstFrameWatch } from './first-frame-watch.ts';
import { appUpdateContextOf, proxyUrlOf } from './app-update-context.ts';
import { InstallGate } from './install-gate.ts';
import { settleAfterStart } from './install-outcome.ts';
import {
  appBundleOf,
  packagedHostScriptIn,
  packagedSeedsIn,
  packagedWebRootIn,
} from './packaged-layout.ts';
import { readPreviousRelease } from './previous-release.ts';
import { readTestHooks } from './test-hooks.ts';
import { isSafeModeLaunch, isShiftHeld, relaunchArgumentsOf } from './safe-mode-launch.ts';
import { loginShellOf, readShellEnvironment } from './shell-environment.ts';
import { createWindowBackgroundStore, type WindowBackgroundStore } from './window-background.ts';

// 打包以后页面产物、host 都在应用包里（布局见 packaged-layout.ts）；开发时在仓库里
const WEB_ROOT = app.isPackaged
  ? packagedWebRootIn(process.resourcesPath)
  : fileURLToPath(new URL('../../web/dist/', import.meta.url));
const HOST_SCRIPT = app.isPackaged ? packagedHostScriptIn(process.resourcesPath) : HOST_ENTRY;
// 安装包带的插件包（需求 0268）只在打包的应用里有；开发版的 host 从仓库插件起
const SEEDS_DIRECTORY = app.isPackaged ? packagedSeedsIn(process.resourcesPath) : undefined;
const PRELOAD = fileURLToPath(new URL('preload.cjs', import.meta.url));
// 跟 preload.cjs 里的一样，改了要一起改
const LOCAL_HOST_CHANNEL = 'openatelier:local-host';
const LOCAL_HOST_REVEAL_DATA_CHANNEL = 'openatelier:local-host-reveal-data';
const LOCAL_HOST_CHANGED_CHANNEL = 'openatelier:local-host-changed';
const SHORTCUT_OVERRIDES_CHANNEL = 'openatelier:shortcut-overrides';
const APP_MENU_COMMANDS_CHANNEL = 'openatelier:app-menu-commands';
const WINDOW_BACKGROUND_CHANNEL = 'openatelier:window-background';
const APP_UPDATE_INSTALL_CHANNEL = 'openatelier:app-update-install';
const APP_UPDATE_SWAP_BACK_CHANNEL = 'openatelier:app-update-swap-back';
const PAGE_READY_CHANNEL = 'openatelier:page-ready';
const CANVAS_FIRST_FRAME_AWAITED_CHANNEL = 'openatelier:canvas-first-frame-awaited';
const CANVAS_FIRST_FRAME_CHANNEL = 'openatelier:canvas-first-frame';
const PAGE_VISIBILITY_CHANNEL = 'openatelier:page-visibility';
const APP_UPDATE_REVEAL_CHANNEL = 'openatelier:app-update-reveal-app';
const APP_UPDATE_RELEASES_CHANNEL = 'openatelier:app-update-open-releases';
const APP_UPDATE_OPEN_PANEL_CHANNEL = 'openatelier:app-update-open-panel';
const SAFE_MODE_OPEN_CHANNEL = 'openatelier:safe-mode-open';
const SAFE_MODE_OPEN_SETTINGS_CHANNEL = 'openatelier:safe-mode-open-settings';
const SAFE_MODE_RESTART_CHANNEL = 'openatelier:safe-mode-restart';
const SAFE_MODE_LOG_FOLDER_CHANNEL = 'openatelier:safe-mode-open-log-folder';
const CANVAS_SUSPECT_CHANNEL = 'openatelier:canvas-suspect';
const OSASCRIPT = '/usr/bin/osascript';
// 没打包的开发版用自己的名字和 host 数据目录，不跟打包出来的混；打包的按 app.json 里的身份（需求 0182）
const DEV_IDENTITY = { appName: 'OpenAtelier Dev', hostHomeName: '.openatelier-dev' } as const;
// 测试时 OPENATELIER_HOME 指到临时目录，Mac 客户端自己的数据放在它下面这个子目录里
const DESKTOP_DATA_DIRECTORY = 'desktop';
const SHELL_ENVIRONMENT_TIMEOUT_MS = 10_000;
const KEYBOARD_PLATFORM = process.platform === 'darwin' ? 'mac' : 'other';
// 不要系统标题栏，页面铺满整个窗口，红绿灯垫在页面左上角那块 76 × 32 的浮块上（需求 0197，设计第 10.3 节）。
// titleBarOverlay 打开 Web 标准的 Window Controls Overlay：页面从 navigator.windowControlsOverlay 知道红绿灯露没露着，
// 全屏时系统把红绿灯收进菜单栏、它跟着变成不显示，页面就不画那块和顶边拖窗口的细条。浮层的高到那块的下沿（12 + 32）
const TITLEBAR_HEIGHT = 44;
// 红绿灯（三个 14 见方、隔 9，共 60 宽，macOS 26 实测）在那块里居中：那块离窗口左、上各 12，宽 76、高 32，
// 改它要一起改 packages/workbench/src/window-chrome/traffic-chip.ts 和 window-chrome.module.css
const TRAFFIC_LIGHTS_LEFT = 20;
const TRAFFIC_LIGHTS_TOP = 21;
/**
 * 自动化测试时设成 1：窗口不显示、应用不进程序坞也不激活，不在用户屏幕上弹窗、不抢焦点（需求 0069）。
 * 没显示过的窗口里页面照样算可见、有焦点，动画帧和计时器照常走（实测），测试照样能读页面、按键。只给测试用。
 */
const IS_HIDDEN_FOR_TESTS = process.env.OPENATELIER_TEST_HIDDEN === '1';
// 软件更新的测试开关：只有测试包里有，正式包里这个函数永远给 undefined（test-hooks.ts）
const testHooks = readTestHooks(process.env);
const UPDATE_LOG_FILE = 'update.log';
const LOGS_DIRECTORY = 'logs';

// 页面构建写在产物旁边的版本和身份；读不出来就是构建坏了，启动直接失败
const appInfo = parseAppBuildInfo(readFileSync(join(WEB_ROOT, APP_INFO_FILE), 'utf8'));
const identity = app.isPackaged ? appInfo.identity : DEV_IDENTITY;

/** 数据目录：测试时在 OPENATELIER_HOME 下；别的按身份，beta、正式版、开发版各用各的。 */
function chooseDataDirectory(): void {
  const home = process.env.OPENATELIER_HOME;
  if (home !== undefined && home !== '') {
    app.setPath('userData', join(home, DESKTOP_DATA_DIRECTORY));
    return;
  }
  app.setName(identity.appName);
  app.setPath('userData', join(app.getPath('appData'), identity.appName));
}

/** host 的数据目录：测试时是 OPENATELIER_HOME；别的按身份，见 {@link chooseDataDirectory}。 */
function hostHome(): string {
  const home = process.env.OPENATELIER_HOME;
  if (home !== undefined && home !== '') {
    return home;
  }
  return join(homedir(), identity.hostHomeName);
}

/**
 * 拉起 host 用的环境（需求 0183）：打包后先从登录 shell 取，不然从访达打开的应用 PATH 不全，host 拉起的 agent
 * 找不到 claude、codex；取不到就照原来的环境，记一条。没打包的开发版从终端起，环境本来就全，不去问。
 */
async function hostEnvironment(signal: AbortSignal): Promise<NodeJS.ProcessEnv> {
  if (!app.isPackaged) {
    return process.env;
  }
  const shellEnvironment = await readShellEnvironment({
    shell: loginShellOf(process.env),
    executable: process.execPath,
    timeoutMs: SHELL_ENVIRONMENT_TIMEOUT_MS,
    environment: process.env,
    signal,
  });
  if (shellEnvironment.kind === 'failed') {
    console.error(`没能从登录 shell 取环境，照原来的环境拉起 host：${shellEnvironment.reason}`);
    return process.env;
  }
  return { ...process.env, ...shellEnvironment.variables };
}

/**
 * 交给 host 的软件更新（需求 0225）：只有打包版、而且 app.json 里有发版钥匙（正式签名的包）才给，开发版和 ad-hoc 签的
 * 包不查。代理照系统设置里给 GitHub 用的那个（Electron 要 ready 以后才问得到）。
 */
async function hostAppUpdate(): Promise<HostAppUpdate | undefined> {
  if (!app.isPackaged) {
    return undefined;
  }
  // 测试开关在正式构建里整个裁掉（test-hooks.ts），正式包永远去 GitHub 查
  const baseUrl = testHooks?.updateBaseUrl ?? RELEASE_SITE_URL;
  const context = appUpdateContextOf({
    appInfo,
    appBundle: appBundleOf(process.resourcesPath),
    previous: await readPreviousRelease(hostHome(), (message) => console.error(message)),
    baseUrl,
  });
  if (context === undefined) {
    return undefined;
  }
  await app.whenReady();
  const proxyRule = await session.defaultSession.resolveProxy(baseUrl);
  const proxy = proxyUrlOf(proxyRule);
  if (proxy === undefined && proxyRule.trim() !== 'DIRECT') {
    console.error(`系统给 ${baseUrl} 的代理是「${proxyRule}」，查更新用不了，直连`);
  }
  return { context, proxy };
}

/**
 * 用 Electron 自带的 Node 跑 host（技术方案第 5.2 节）：开发时直接跑入口的 TS 源码，打包后跑打好的 host.js。
 * 取环境时应用就要退出了（`signal` 已取消），就不建 host，给 undefined。
 */
async function createLocalHost(signal: AbortSignal): Promise<LocalHost | undefined> {
  const environment = await hostEnvironment(signal);
  const appUpdate = await hostAppUpdate();
  if (signal.aborted) {
    return undefined;
  }
  return new LocalHost({
    home: hostHome(),
    appVersion: appInfo.version,
    appUpdate,
    seedsDirectory: SEEDS_DIRECTORY,
    isSafeMode: await safeModeLaunch,
    command: {
      executable: process.execPath,
      args: [HOST_SCRIPT],
      env: { ...environment, ELECTRON_RUN_AS_NODE: '1' },
    },
    log: (message) => console.log(`[host] ${message}`),
  });
}

function logUpdate(message: string): void {
  console.log(`[更新] ${message}`);
}

/** 换包脚本写的更新日志：打包的应用在 `~/Library/Logs/<应用名>/`，测试时在临时数据目录里。 */
function updateLogFile(): string {
  const home = process.env.OPENATELIER_HOME;
  const directory =
    home !== undefined && home !== ''
      ? join(app.getPath('userData'), LOGS_DIRECTORY)
      : app.getPath('logs');
  return join(directory, UPDATE_LOG_FILE);
}

/** 装更新、退回要知道的运行中的这个应用。没打包的开发版不装更新，是 undefined。 */
async function runningApp(): Promise<RunningApp | undefined> {
  if (!app.isPackaged) {
    return undefined;
  }
  const appBundle = appBundleOf(process.resourcesPath);
  const { releaseKeys } = appInfo;
  return {
    hostHome: hostHome(),
    appName: identity.appName,
    bundleId: appInfo.identity.bundleId,
    version: appInfo.version,
    appBundle,
    resources: process.resourcesPath,
    singletonLock: join(app.getPath('userData'), 'SingletonLock'),
    updateLog: updateLogFile(),
    isLaunchedDirectly: testHooks?.isLaunchedDirectly === true,
    // 新包要满足的身份由 app.json 的包名和证书指纹拼（跟签名、检查器同一个 appRequirementOf），不在运行时读自己的签名：
    // 读失败就会退化成认不出身份。ad-hoc 签的包和开发版没有 releaseKeys，没有能认新包的身份，不装
    requirement:
      releaseKeys === null
        ? undefined
        : appRequirementOf(appInfo.identity.bundleId, releaseKeys.certificateSha1),
    log: logUpdate,
  };
}

// 这两样都只能在应用 ready 之前做
protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);
chooseDataDirectory();
app.setAboutPanelOptions({
  applicationName: identity.appName,
  applicationVersion: appInfo.version,
  version: appInfo.commit,
});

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
// 退出链已经在走：再来的 before-quit（比如装更新又调了一次 app.quit()）只拦下，不再走第二遍
let isQuitting = false;
const installGate = new InstallGate();
// 点了「重启并安装」或「回到上一个版本」、核过了：退出时停 host 连接上的一起停，最后起换包脚本
let relayOnQuit: { readonly app: RunningApp; readonly relay: RelayPlan } | undefined;

// 同一个数据目录只开一个：第二个直接退出，把已经开着的窗口带到前面。装更新时换包脚本也靠这一条认「有没有别的窗口」
const isOnlyInstance = app.requestSingleInstanceLock();
if (!isOnlyInstance) {
  app.exit(0);
}

// 跑一次 osascript（读 ⇧ 用）：超时就杀掉，回标准输出
function runOsascript(args: readonly string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(OSASCRIPT, args, { timeout: timeoutMs }, (error, stdout) => {
      if (error === null) {
        resolve(stdout);
      } else {
        reject(error);
      }
    });
  });
}

// 这次是不是以安全模式启动（需求 0267）：带了 --safe-mode，或者启动时按着 ⇧。测试时不读 ⇧（测试用参数模拟），
// 第二个实例马上就退出，也不读。一加载就开始读，跟取环境并行，起 host 之前要用
const safeModeLaunch: Promise<boolean> =
  isOnlyInstance && !IS_HIDDEN_FOR_TESTS
    ? isSafeModeLaunch(process.argv, () =>
        isShiftHeld({ run: runOsascript, log: (message) => console.error(message) }),
      )
    : isSafeModeLaunch(process.argv, undefined);

// 第二个实例不取环境、不起 host（它马上就退出）。别的一加载就开始取环境，不等窗口：最多 10 秒，窗口先从本地存储画出来
const shellProbe = new AbortController();
const localHostReady: Promise<LocalHost | undefined> = isOnlyInstance
  ? createLocalHost(shellProbe.signal)
  : Promise.resolve(undefined);
app.on('second-instance', () => {
  const [window] = openWindows;
  if (window === undefined) {
    return;
  }
  if (window.isMinimized()) {
    window.restore();
  }
  // 窗口被隐藏了（⌘H）也要拿出来；测试时窗口一直藏着，不 show，免得弹到屏幕上
  if (!IS_HIDDEN_FOR_TESTS) {
    window.show();
  }
  window.focus();
});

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

// 用户改过的快捷键由页面交过来（配置文件只由 host 读，需求 0052）；交过来之前按默认键
let shortcutOverrides = parseShortcutOverrides({});

function receiveShortcutOverrides(): void {
  ipcMain.on(SHORTCUT_OVERRIDES_CHANNEL, (event, received: unknown) => {
    // 只认应用自己的页面交来的（需求 0281 一审 S2），跟安全模式、更新那几条一样
    if (!isFromAppPage(event)) {
      return;
    }
    try {
      shortcutOverrides = parseShortcutOverrides(received);
    } catch (error) {
      // 在主进程里抛出去会弹一个错误框；照旧用原来的键
      console.error(error);
    }
  });
}

// 页面贴完外观交来外框色（需求 0103）：发来的那个窗口马上换底色，记下来，下次建窗口先用，页面画出来之前不闪别的颜色
function receiveWindowBackground(store: WindowBackgroundStore): void {
  ipcMain.on(WINDOW_BACKGROUND_CHANNEL, (event, received: unknown) => {
    let color: string;
    try {
      color = parseBackgroundColor(received);
    } catch (error) {
      // 在主进程里抛出去会弹一个错误框；窗口照旧用原来的底色
      console.error(error);
      return;
    }
    BrowserWindow.fromWebContents(event.sender)?.setBackgroundColor(color);
    store.remember(color).catch((error: unknown) => console.error('窗口底色没记下', error));
  });
}

// 快捷键规则的类型在 sdk 里，主进程不直接依赖 sdk，从截键的函数上取
type KeyPress = Parameters<typeof isFullScreenShortcut>[0];
type KeyboardSettings = Parameters<typeof isFullScreenShortcut>[1];

/** Electron 的一次按键换成快捷键规则认的样子（`getModifierState` 照 DOM 的修饰键名问）。 */
function keyPressOf(input: Electron.Input): KeyPress {
  const heldModifiers = new Map([
    ['Meta', input.meta],
    ['Control', input.control],
    ['Alt', input.alt],
    ['Shift', input.shift],
  ]);
  return {
    key: input.key,
    code: input.code,
    getModifierState: (modifier: string) => heldModifiers.get(modifier) === true,
  };
}

function currentKeyboard(): KeyboardSettings {
  return { platform: KEYBOARD_PLATFORM, overrides: shortcutOverrides };
}

// 全屏键在页面之前截下，直接切原生全屏（需求 0025），理由见 isFullScreenShortcut
function toggleFullScreenOnShortcut(window: BrowserWindow): void {
  window.webContents.on('before-input-event', (event, input) => {
    const isShortcut =
      input.type === 'keyDown' &&
      !input.isComposing &&
      isFullScreenShortcut(keyPressOf(input), currentKeyboard());
    if (!isShortcut) {
      return;
    }
    event.preventDefault();
    window.setFullScreen(!window.isFullScreen());
  });
}

// 页面要从应用菜单手里截的命令（需求 0281），由页面按登记表交过来；交过来之前一个都不截，跟没有画布时一样
let appMenuCommands: readonly AppMenuCommand[] = [];

function receiveAppMenuCommands(): void {
  ipcMain.on(APP_MENU_COMMANDS_CHANNEL, (event, received: unknown) => {
    // 只认应用自己的页面交来的（需求 0281 一审 S2），跟安全模式、更新那几条一样
    if (!isFromAppPage(event)) {
      return;
    }
    try {
      appMenuCommands = parseAppMenuCommands(received);
    } catch (error) {
      // 在主进程里抛出去会弹一个错误框；照旧用原来的那份
      console.error(error);
    }
  });
}

// 页面要的键（如画布缩放 ⌘= ⌘- ⌘0，需求 0189）这一下让应用菜单不接，按键照常交给页面。不 preventDefault：那样页面也收不到。
// 每次按键都重新设一遍，别的键照旧给菜单（⌘Q、⌘H 这些）
function keepAppMenuKeysForPage(window: BrowserWindow): void {
  window.webContents.on('before-input-event', (_event, input) => {
    const isPageKey =
      input.type === 'keyDown' &&
      isAppMenuShortcut(keyPressOf(input), currentKeyboard(), appMenuCommands);
    window.webContents.setIgnoreMenuShortcuts(isPageKey);
  });
}

// 内核页面的根第一次提交时经 preload 报一声（需求 0226、0265）：判这一版「起好了」要它，跟画布分开
const { promise: pageReady, resolve: reportPageReady } = Promise.withResolvers<void>();

/** 只认应用自己的页面发来的：页面本来跳不出去、子框架也拿不到 preload，这里再兜一层（纵深防御）。 */
function isFromAppPage(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  return isAppPage(event.senderFrame?.url ?? '');
}

const NOT_APP_PAGE = { reason: '不是应用自己的页面' } as const;

/** 判能不能装（换包），能就记下换包脚本的参数、退出应用；不能就回原因给页面。 */
async function decideAndQuit(
  decide: (running: RunningApp) => Promise<InstallDecision>,
): Promise<{ readonly reason: string } | undefined> {
  if (!app.isPackaged) {
    return { reason: DEV_BUILD_REFUSAL };
  }
  const start = await decideInstall({ gate: installGate, runningApp, decide });
  if (start.kind === 'refused') {
    return { reason: start.reason };
  }
  relayOnQuit = { app: start.app, relay: start.relay };
  app.quit();
  return undefined;
}

/**
 * 页面经 preload 调「重启并安装」「回到上一个版本」（需求 0226，界面在 0227）：装不了回原因；装得了应用就退出，
 * 这次调用不再有回音。页面只给版本号，路径由主进程自己找。
 */
function serveAppUpdate(): void {
  ipcMain.handle(APP_UPDATE_INSTALL_CHANNEL, (event, version: unknown) => {
    if (!isFromAppPage(event)) {
      return NOT_APP_PAGE;
    }
    if (typeof version !== 'string') {
      return { reason: '要装的版本号不对' };
    }
    return decideAndQuit((running) => prepareInstall(running, version));
  });
  ipcMain.handle(APP_UPDATE_SWAP_BACK_CHANNEL, (event) => {
    if (!isFromAppPage(event)) {
      return NOT_APP_PAGE;
    }
    return decideAndQuit(async (running) =>
      prepareSwapBack(running, await readPreviousRelease(running.hostHome, logUpdate)),
    );
  });
  // 在访达里显示哪个包、打开哪个地址都由主进程自己定，页面传不进来（需求 0227）
  ipcMain.on(APP_UPDATE_REVEAL_CHANNEL, (event) => {
    if (isFromAppPage(event)) {
      shell.showItemInFolder(appBundleOf(process.resourcesPath));
    }
  });
  ipcMain.on(APP_UPDATE_RELEASES_CHANNEL, (event) => {
    if (isFromAppPage(event)) {
      shell
        .openExternal(RELEASES_PAGE_URL)
        .catch((error: unknown) => console.error('[更新] 没能打开 release 页面', error));
    }
  });
}

/**
 * 应用菜单的「回到上一个版本…」（需求 0227）：主进程自己弹系统对话框确认，确认了直接换回，不经过页面（新版页面坏了也用得上）。
 * 没有上一个版本也走同一条路，由 prepareSwapBack 给原因；回不去照原话弹一个提示。
 */
async function swapBackFromMenu(locale: Locale): Promise<void> {
  const previous = await readPreviousRelease(hostHome(), logUpdate);
  if (previous !== undefined) {
    const { response } = await dialog.showMessageBox(
      swapBackDialogOf({
        locale,
        previous,
        current: appInfo.version,
        isCanvasCleared: willClearCanvas(previous.canvasFormat, appInfo.dataFormats.canvas),
      }),
    );
    if (response !== SWAP_BACK_CONFIRM) {
      return;
    }
  }
  const refusal = await decideAndQuit((running) => prepareSwapBack(running, previous));
  if (refusal !== undefined) {
    await dialog.showMessageBox(swapBackRefusedDialogOf(locale, refusal.reason));
  }
}

// 菜单的事交给每个窗口的页面：页面里的逻辑接着做
function sendToWindows(channel: string): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(channel);
  }
}

/**
 * 整个重开应用（需求 0267）：带上或去掉 --safe-mode。照常退出（窗口写完、停掉拉起的 host），退出以后 Electron 按这些参数再开
 * 一个；页面上已经起了的插件前端部分跟着没。
 */
function restartApp(isSafeMode: boolean): void {
  app.relaunch({ args: relaunchArgumentsOf(process.argv, isSafeMode) });
  app.quit();
}

/** 菜单的「以安全模式重新启动」「正常重新启动」：先弹系统对话框确认（页面上的那两个由页面自己确认过再发来）。 */
async function restartFromMenu(locale: Locale, isSafeMode: boolean): Promise<void> {
  const { response } = await dialog.showMessageBox(restartDialogOf(locale, isSafeMode));
  if (response === RESTART_CONFIRM) {
    restartApp(isSafeMode);
  }
}

/** 安全模式页的「以安全模式重新启动」「正常重新启动」「打开日志文件夹」（需求 0267）：只收应用自己的页面发来的。 */
function serveSafeMode(): void {
  ipcMain.on(SAFE_MODE_RESTART_CHANNEL, (event, isSafeMode: unknown) => {
    if (isFromAppPage(event) && typeof isSafeMode === 'boolean') {
      restartApp(isSafeMode);
    }
  });
  ipcMain.on(SAFE_MODE_LOG_FOLDER_CHANNEL, (event) => {
    if (!isFromAppPage(event)) {
      return;
    }
    openFolder(dirname(updateLogFile()), '日志文件夹');
  });
}

/** 在访达里打开这个目录本身（不是在它的上一级里选中它）：数据目录是点开头的隐藏目录，选中了访达默认也看不见。没打开记一笔。 */
function openFolder(folder: string, what: string): void {
  shell.openPath(folder).then(
    (problem) => {
      if (problem !== '') {
        console.error(`${what}没打开：${problem}`);
      }
    },
    (error: unknown) => console.error(`${what}没打开`, error),
  );
}

/**
 * 应用菜单（需求 0227，模板见 app-menu.ts）：「检查更新…」通知页面打开更新面板，逻辑在页面里；「回到上一个版本…」
 * 启动时没有上一个版本就是灰的（有了上一个只会是换过包，换包要重启，菜单跟着重建）。
 */
async function installAppMenu(): Promise<void> {
  const locale = menuLocaleOf(app.getPreferredSystemLanguages());
  const previous = await readPreviousRelease(hostHome(), logUpdate);
  const template = appMenuTemplate({
    locale,
    appName: identity.appName,
    hasPrevious: previous !== undefined,
    isSafeMode: await safeModeLaunch,
    actions: {
      openSettings: () => sendToWindows(SAFE_MODE_OPEN_SETTINGS_CHANNEL),
      recoverPlugins: () => sendToWindows(SAFE_MODE_OPEN_CHANNEL),
      checkForUpdates: () => sendToWindows(APP_UPDATE_OPEN_PANEL_CHANNEL),
      restart: (isSafeMode) => {
        restartFromMenu(locale, isSafeMode).catch((error: unknown) =>
          console.error('重新启动没成', error),
        );
      },
      swapBack: () => {
        swapBackFromMenu(locale).catch((error: unknown) =>
          console.error('[更新] 回到上一个版本出错了', error),
        );
      },
    },
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** 打包的应用每次启动：host 起好以后交上次的换包结果；这一版在试用中的，等内核页面的根提交了再报起好。 */
function settleAppUpdate(): void {
  if (!app.isPackaged) {
    return;
  }
  settleAfterStart(
    { hostHome: hostHome(), version: appInfo.version, log: logUpdate },
    {
      hostReady: localHostReady.then((localHost) => localHost?.start()),
      pageReady,
      skipHealthyVersion: testHooks?.skipHealthyVersion,
    },
  ).catch((error: unknown) => console.error('[更新] 收换包结果出错了', error));
}

/** 一个窗口里的页面起来时报的（需求 0265）：这个窗口是谁、页面看不看得见、正在等的画布第一帧。 */
interface PageStartup {
  readonly window: BrowserWindow;
  windowId: string | undefined;
  isPageVisible: boolean;
  watch: FirstFrameWatch | undefined;
  readonly visibilityListeners: Set<() => void>;
}

const pageStartups = new Map<number, PageStartup>();

// 开窗口时登记：主进程只认自己开的窗口里的页面报来的
function trackPageStartup(window: BrowserWindow): void {
  const contents = window.webContents;
  const startup: PageStartup = {
    window,
    windowId: undefined,
    isPageVisible: true,
    watch: undefined,
    visibilityListeners: new Set(),
  };
  pageStartups.set(contents.id, startup);
  contents.once('destroyed', () => {
    startup.watch?.dispose();
    pageStartups.delete(contents.id);
  });
  // 页面重载、导航：这一次的等待作废，新页面要等再说
  contents.on('did-start-loading', () => {
    startup.watch?.dispose();
    startup.watch = undefined;
  });
  // 渲染进程没响应：还在等画布第一帧就算画布可疑
  window.on('unresponsive', () => startup.watch?.unresponsive());
}

// 画布可疑：告诉 host（经 host.sock），再照 suspectActionOf 做这一步（需求 0267 一审 M1）：卡死的主进程自己弄掉渲染进程再重载；
// 没第一帧的把 host 的回答交给页面（要重载先提示再由页面重载，不重载交给安全模式页），要重载时另开兜底计时
function reportCanvasSuspect(
  window: BrowserWindow,
  windowId: string | undefined,
  reason: UiSuspectRequest['reason'],
): void {
  const act = (shouldReload: boolean | undefined): void => {
    const action = suspectActionOf(reason, shouldReload);
    if (action === undefined || window.isDestroyed()) {
      return;
    }
    if (action.kind === 'crash-and-reload') {
      window.webContents.forcefullyCrashRenderer();
      window.webContents.reload();
      return;
    }
    window.webContents.send(CANVAS_SUSPECT_CHANNEL, action.shouldReload);
    if (action.hasFallback) {
      reloadIfPageDoesNot(window);
    }
  };
  if (windowId === undefined) {
    console.error('画布可疑，但页面没报过这个窗口是谁');
    act(undefined);
    return;
  }
  reportUiSuspect(hostHome(), { windowId, reason }).then(act, (error: unknown) => {
    console.error('画布可疑没报给 host', error);
    act(undefined);
  });
}

// 交给页面重载以后的兜底：到时还没看到页面开始重载（页面的脚本没接住），主进程自己重载。只认主框架换文档的导航（复审 R1）
function reloadIfPageDoesNot(window: BrowserWindow): void {
  const { webContents } = window;
  const onNavigation = (navigation: { isMainFrame: boolean; isSameDocument: boolean }): void => {
    if (isPageReloadStart(navigation)) {
      clearTimeout(timer);
      webContents.off('did-start-navigation', onNavigation);
    }
  };
  const timer = setTimeout(() => {
    webContents.off('did-start-navigation', onNavigation);
    if (!window.isDestroyed()) {
      webContents.reload();
    }
  }, PAGE_RELOAD_FALLBACK_MS);
  webContents.on('did-start-navigation', onNavigation);
}

// 窗口看得见（没藏、没最小化、页面没被整个遮住）时才计第一帧的 15 秒
function watchFirstFrame(startup: PageStartup): FirstFrameWatch {
  const { window } = startup;
  return new FirstFrameWatch({
    isVisible: () => window.isVisible() && !window.isMinimized() && startup.isPageVisible,
    onVisibilityChange: (listener) => {
      window.on('show', listener);
      window.on('hide', listener);
      window.on('minimize', listener);
      window.on('restore', listener);
      startup.visibilityListeners.add(listener);
      return () => {
        window.off('show', listener);
        window.off('hide', listener);
        window.off('minimize', listener);
        window.off('restore', listener);
        startup.visibilityListeners.delete(listener);
      };
    },
    afterDelay: (delayMs, callback) => {
      const timer = setTimeout(callback, delayMs);
      return () => clearTimeout(timer);
    },
    now: () => Date.now(),
    onSuspect: (reason) => reportCanvasSuspect(window, startup.windowId, reason),
  });
}

/**
 * 页面起来的几个时刻（需求 0265）：内核页面的根提交了（判软件起好了、记下这个窗口是谁）；版本组里有画布，从现在起在窗口看得见
 * 时等它的第一帧；画布报了第一帧；页面看不看得见变了。
 */
function servePageStartup(): void {
  ipcMain.on(PAGE_READY_CHANNEL, (event, windowId: unknown) => {
    const startup = startupOf(event);
    if (startup === undefined || typeof windowId !== 'string') {
      return;
    }
    reportPageReady();
    startup.windowId = windowId;
  });
  ipcMain.on(CANVAS_FIRST_FRAME_AWAITED_CHANNEL, (event, isPageVisible: unknown) => {
    const startup = startupOf(event);
    if (startup === undefined) {
      return;
    }
    startup.isPageVisible = isPageVisible === true;
    startup.watch?.dispose();
    startup.watch = watchFirstFrame(startup);
  });
  ipcMain.on(CANVAS_FIRST_FRAME_CHANNEL, (event) => startupOf(event)?.watch?.firstFrame());
  ipcMain.on(PAGE_VISIBILITY_CHANNEL, (event, isPageVisible: unknown) => {
    const startup = startupOf(event);
    if (startup === undefined) {
      return;
    }
    startup.isPageVisible = isPageVisible === true;
    for (const listener of startup.visibilityListeners) {
      listener();
    }
  });
}

// 报来的是主进程自己开的窗口里应用自己的页面才认
function startupOf(event: Electron.IpcMainEvent): PageStartup | undefined {
  return isFromAppPage(event) ? pageStartups.get(event.sender.id) : undefined;
}

// 页面经 preload 要本机 host 的地址和凭据（等 host 起好）；重新拉起换了端口时推给每个窗口；要在访达里显示它的数据目录时，
// 打开哪个由这里按拉起 host 时的目录定，页面不传路径（需求 0288）
function serveLocalHost(): void {
  ipcMain.on(LOCAL_HOST_REVEAL_DATA_CHANNEL, (event) => {
    if (isFromAppPage(event)) {
      openFolder(hostHome(), '数据目录');
    }
  });
  ipcMain.handle(LOCAL_HOST_CHANNEL, async () => {
    const localHost = await localHostReady;
    if (localHost === undefined) {
      throw new Error('应用在退出，不起 host');
    }
    return localHost.start();
  });
  void localHostReady.then((localHost) =>
    localHost?.onEndpointChange((endpoint) => {
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send(LOCAL_HOST_CHANGED_CHANNEL, endpoint);
      }
    }),
  );
}

/** 窗口不离开应用自己的页面（需求 0093）：页面上的兜底拦下了没人接的拖放，这里再兜一层，什么方式要跳到外面都不跳。 */
function keepOnAppPage(window: BrowserWindow): void {
  window.webContents.on('will-navigate', (event) => {
    if (!isAppPage(event.url)) {
      event.preventDefault();
    }
  });
}

async function openMainWindow(): Promise<void> {
  protocol.handle(
    SCHEME,
    createAppProtocolHandler({
      webRoot: WEB_ROOT,
      localHost: () => localHostReady,
      fetch: (url, init) => net.fetch(url, init),
      logUnavailable: (error) => console.error('插件文件转不到本机 host', error),
    }),
  );
  serveLocalHost();
  serveAppUpdate();
  servePageStartup();
  serveSafeMode();
  settleAppUpdate();
  installAppMenu().catch((error: unknown) => console.error('[更新] 应用菜单没建好', error));
  receiveShortcutOverrides();
  receiveAppMenuCommands();
  const windowBackground = createWindowBackgroundStore(app.getPath('userData'));
  receiveWindowBackground(windowBackground);
  const backgroundColor = windowBackground.read();
  // 不等 host 起好再开窗口：画布从本地存储读，先画出来
  localHostReady
    .then((localHost) => localHost?.start())
    .catch((error: unknown) => console.error('本机 host 没起来', error));
  const mainWindow = new BrowserWindow({
    title: 'OpenAtelier',
    titleBarStyle: 'hidden',
    titleBarOverlay: { height: TITLEBAR_HEIGHT },
    trafficLightPosition: { x: TRAFFIC_LIGHTS_LEFT, y: TRAFFIC_LIGHTS_TOP },
    show: !IS_HIDDEN_FOR_TESTS,
    // 第一次打开没有记录：用 Electron 默认的底色，页面贴完外观马上换
    ...(backgroundColor === undefined ? {} : { backgroundColor }),
    webPreferences: { preload: PRELOAD },
  });
  closeAfterFlush(mainWindow);
  toggleFullScreenOnShortcut(mainWindow);
  keepAppMenuKeysForPage(mainWindow);
  keepOnAppPage(mainWindow);
  trackPageStartup(mainWindow);
  await mainWindow.loadURL(PAGE_URL);
}

// 退出应用时先让所有窗口写完，再停掉拉起的 host（关掉后要不要留在后台以后再定，现在跟着退出），最后真的退出
app.on('before-quit', (event) => {
  if (isQuitPrepared) {
    return;
  }
  event.preventDefault();
  if (isQuitting) {
    return;
  }
  isQuitting = true;
  // 退出开始以后不再接装更新；已经判下来要装的（就是它让应用退出的）照常装
  installGate.close();
  const closing = [...openWindows];
  // 还在取环境就不等了（最多要 10 秒）：停掉 shell，不起 host
  shellProbe.abort();
  // 装更新时连接上的 host 一起停：换包时数据目录里不能还有 host 和引擎在跑
  const pendingRelay = relayOnQuit;
  void Promise.all(closing.map((window) => prepareToClose(window)))
    .then(() => localHostReady)
    .then((localHost) =>
      pendingRelay === undefined ? localHost?.stop() : localHost?.stopIncludingAttached(),
    )
    // 停不下来也要退：记下来，接着退出（换包脚本会等 host 放开锁，等不到就中止）
    .catch((error: unknown) => console.error('退出时没能停好本机 host', error))
    .then(async () => {
      closing.forEach((window) => preparedWindows.add(window));
      isQuitPrepared = true;
      if (pendingRelay === undefined) {
        app.quit();
        return;
      }
      await launchRelay(pendingRelay.app, pendingRelay.relay);
      app.exit(0);
    })
    .catch((error: unknown) => {
      // 脚本没起来：什么包都没动，照常退出，下次打开还是旧版
      console.error('[更新] 换包脚本没起来', error);
      app.exit(1);
    });
});

// 测试时不进程序坞、不当前台应用：Mac 上普通应用一开窗口就被激活，把用户正在用的窗口的焦点抢走
if (IS_HIDDEN_FOR_TESTS && process.platform === 'darwin') {
  app.setActivationPolicy('prohibited');
}

/**
 * 没打包的开发版没有应用包，程序坞里是 Electron 自带的图标，换成开发版那张（需求 0234）。系统的「关于」面板也用这张：
 * 它取的是应用当前的图标。打包的版本用应用包自己的图标（Info.plist 里的 .icns），不用设。
 */
function useDevDockIcon(): void {
  if (app.isPackaged || app.dock === undefined) {
    return;
  }
  const iconFile = devIconFile();
  const icon = nativeImage.createFromPath(iconFile);
  // 读不出来时 Electron 不报错、给一张空图，照样设上去程序坞就是空白：留着默认图标，记一条
  if (icon.isEmpty()) {
    console.error(`开发版的程序坞图标读不出来：${iconFile}`);
    return;
  }
  app.dock.setIcon(icon);
}

// 不用顶层 await：模块求值要尽快结束，Playwright 的 Electron 驱动要等它结束才能接管
app
  .whenReady()
  .then(() => {
    useDevDockIcon();
    return openMainWindow();
  })
  .catch((error: unknown) => {
    console.error('主窗口没能打开', error);
    app.exit(1);
  });
