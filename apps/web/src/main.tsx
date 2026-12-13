import type { PageActivator, UiRoleStates } from '@openatelier/client-core';
import {
  AppearanceRuntimeService,
  AppUpdateService,
  ConfigService,
  createClientAppInfo,
  createClientRoot,
  createWebSocketConnector,
  HostsService,
  startPagePlugins,
  PluginTable,
  startWorkbench,
  StateService,
  WORKBENCH_DATABASE,
  type AppUpdateEntry,
  type BuiltInPlugin,
  type PagePluginsParts,
  type PluginTestApis,
  type WorkbenchOptions,
  type WorkbenchRuntime,
  type ShortcutCatalogService,
} from '@openatelier/client-core';
import {
  clientIdSchema,
  generalConfig,
  type AppUpdateDesktopActions,
  type KeyboardSettings,
  type Locale,
} from '@openatelier/sdk';
import '@openatelier/ui/theme.css';
import {
  firstCanvasOf,
  captureDocumentFocus,
  liveKeyboard,
  liveLocale,
  LiveWorkbench,
  readPrefs,
  safeModeOf,
  showUiGroupNotice,
  unreadableCanvasOf,
  type SafeModeActions,
  type LiveValue,
  type LiveWorkbenchProps,
} from '@openatelier/workbench';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { appVersion } from 'virtual:openatelier/app-version';
import { colorSchemeOf, followAppearance } from './appearance.ts';
import { createBrowserClipboard, browserPlatform } from './clipboard.ts';
import { appMenuCommandsOf, type LocalHostSource } from './desktop-bridge.ts';
import { keyboardPlatformOf } from './keyboard.ts';
import { follow, fullScreenKeyboardOf } from './live-settings.ts';
import { registerLocalHost } from './local-host.ts';
import { loadStylesheet } from './plugin-style.ts';
import { followSafeModeHost, followSafeModeMenu, safeModeActionsOf } from './safe-mode-entry.ts';
import { createPageUiGroup, type PageUiGroup } from './page-ui-group.ts';
import type * as Testing from './testing.ts';
import { createBrowserStoragePlatform } from './storage/browser-platform.ts';
import { createConfigCache } from './storage/config-cache.ts';
import { createStateCache } from './storage/state-cache.ts';
import { trackUserGestures } from './user-gesture.ts';
import { installFullScreenShortcut } from './window-full-screen.ts';

type ClientRoot = ReturnType<typeof createClientRoot>;

/** 冷启动计时的起点：读存储、修数据、建模型，到卡片画出来。性能测试从它量起。 */
const STORAGE_READ_MARK = 'openatelier:storage-read-start';

/**
 * 把工作台画进页面的 `#root`。
 * @throws 页面里没有 `#root` 时
 */
function mount(props: LiveWorkbenchProps): void {
  const container = document.querySelector('#root');
  if (container === null) {
    throw new Error('页面里没有 #root');
  }
  createRoot(container).render(
    <StrictMode>
      <LiveWorkbench {...props} />
    </StrictMode>,
  );
}

// 浏览器的计时器：host 连接重连、插件前端部分的时限都用它
function afterDelay(delayMs: number, callback: () => void): () => void {
  const timer = setTimeout(callback, delayMs);
  return () => clearTimeout(timer);
}

// 页面上的 ctx.hosts、ctx.config、ctx.state。地址由入口登记：Mac 客户端从 preload，
// 开发页面从 pnpm dev:web，测试构建从测试钩子。插件不编进页面：按本机 host 的注册表登记，触发了才从同源地址取前端部分
// （需求 0242、0250），插件要的登记表由工作台建好以后它们才 apply
function startHosts(
  root: ClientRoot,
  pluginTable: PluginTable,
  plugins: {
    readonly builtIn: readonly BuiltInPlugin[];
    readonly isUserGesture: () => boolean;
    readonly windowId: string;
    readonly uiGroup: PagePluginsParts['uiGroup'];
    /** 插件经 `ctx.testing` 交测试接口的表（需求 0284）：只有开发模式和测试构建给，正式构建里插件拿到 `undefined`。 */
    readonly testing: PluginTestApis | undefined;
  },
): {
  readonly hosts: HostsService;
  readonly config: ConfigService;
  readonly state: StateService;
  readonly pages: PageActivator;
  readonly uiRoles: UiRoleStates;
} {
  const hosts = new HostsService(root, {
    platform: {
      connect: createWebSocketConnector(WebSocket),
      afterDelay,
      now: () => Date.now(),
    },
    identity: {
      clientId: clientIdSchema.parse(crypto.randomUUID()),
      kind: 'page',
      version: appVersion,
    },
    localWindowId: plugins.windowId,
  });
  const config = new ConfigService(root, { hosts, cache: createConfigCache(), pluginTable });
  // 归属跟配置共用同一张身份表：模型里的调用按登记组件的插件算
  const state = new StateService(root, { hosts, pluginTable, cache: createStateCache() });
  const { activator: pages, uiRoles } = startPagePlugins(root, {
    pluginTable,
    importModule: (url) => import(/* @vite-ignore */ url),
    loadStyle: loadStylesheet,
    // 先同源 HEAD 探一下（需求 0265，不整个取两遍）：取不到（断网、连接断了、404）只在这个窗口算，取得到以后 import 出错才是
    // 插件起不来。不直接 import 按失败的原因分：Chromium 里取不到和模块求值都只抛 TypeError，只能比消息才分得开
    isReachable: (url) =>
      fetch(url, { method: 'HEAD' }).then(
        (response) => response.ok,
        () => false,
      ),
    afterDelay,
    origin: location.origin,
    builtIn: plugins.builtIn,
    isUserGesture: plugins.isUserGesture,
    uiGroup: plugins.uiGroup,
    // 读写出错不往上抛，只是这次打开记不住
    prefsOf: (pluginId) =>
      readPrefs(pluginId, (message, error) => root.logger('prefs').warn(message, error)),
    ...(plugins.testing === undefined ? {} : { testing: plugins.testing }),
  });
  return { hosts, config, state, pages, uiRoles };
}

function logToConsole(root: ClientRoot): void {
  root.logger.exporter({
    export: (message) => {
      const log = message.type === 'error' ? console.error : console.warn;
      if (message.type === 'error' || message.type === 'warn') {
        log(`[${message.name}]`, ...message.args);
      }
    },
  });
}

/**
 * 页面上的 `ctx.appearance`，并让页面一直跟着它（需求 0103）。要等外壳登记好内置主题；在画出界面之前贴上，
 * 第一次打开（首屏脚本没东西可贴）时界面一出来就是对的颜色。
 */
function startAppearance(root: ClientRoot, config: ConfigService, runtime: WorkbenchRuntime): void {
  const appearance = new AppearanceRuntimeService(root, {
    config,
    themes: runtime.themes,
    colorScheme: colorSchemeOf((query) => matchMedia(query)),
  });
  followAppearance(appearance, { document, window: globalThis.openatelierWindow });
}

// 读屏、浏览器挑中文字形都看它
function setPageLanguage(locale: Locale): void {
  document.documentElement.lang = locale;
}

/** 要从应用菜单手里截的命令交给 Mac 客户端主进程（需求 0281）：快捷键登记表变了就再交一次；浏览器页面里没有应用菜单。 */
function reportAppMenuCommands(shortcuts: ShortcutCatalogService): void {
  const receiver = globalThis.openatelierKeyboard;
  if (receiver === undefined) {
    return;
  }
  const report = (): void => receiver.setAppMenuCommands(appMenuCommandsOf(shortcuts.list()));
  shortcuts.subscribe(report);
  report();
}

/** 全屏键交给在页面之前认它的一方：Mac 客户端里是主进程，浏览器页面里是页面自己的监听。 */
function installFullScreen(root: ClientRoot, keyboard: LiveValue<KeyboardSettings>): void {
  follow(keyboard, ({ overrides }) => globalThis.openatelierKeyboard?.setOverrides(overrides));
  installFullScreenShortcut(keyboard.get, (error) =>
    root.logger('window').error('全屏没切成', error),
  );
}

/** 把本机 host 登记进 `ctx.hosts`；这个窗口没有本机 host（没有来源）时什么都不做。 */
function connectLocalHost(
  root: ClientRoot,
  hosts: HostsService,
  localHost: LocalHostSource | undefined,
): void {
  if (localHost === undefined) {
    return;
  }
  registerLocalHost(hosts, localHost).catch((error: unknown) =>
    root.logger('hosts').error('本机 host 没登记上', error),
  );
}

/**
 * 软件更新交给工作台运行时的（需求 0226、0227、0291）：状态跟着本机 host；装、退回、在访达里显示、打开 release 页面、菜单的
 * 「检查更新…」，都走 Mac 客户端的 preload。浏览器页面里没有这座桥：装不了。浮岛和页面侧门面读的都是这一份。只交内核要的
 * 那几样，不把整座桥交出去。
 */
function appUpdateEntryOf(hosts: HostsService): AppUpdateEntry {
  const service = new AppUpdateService(hosts);
  const bridge = globalThis.openatelierAppUpdate;
  if (bridge === undefined) {
    return { service, actions: undefined, onOpenRequest: undefined };
  }
  const actions: AppUpdateDesktopActions = {
    install: (version) => bridge.install(version),
    swapBack: () => bridge.swapBack(),
    revealApp: () => bridge.revealApp(),
    openReleasesPage: () => bridge.openReleasesPage(),
  };
  return { service, actions, onOpenRequest: (listener) => bridge.onOpenPanel(listener) };
}

/**
 * 交给运行时的、Mac 客户端主进程才做得了的（需求 0291、0288）：软件更新入口，在访达里显示本机 host 的数据目录。浏览器页面里
 * 没有桥：更新只能看不能装，数据目录不出按钮。
 */
function desktopOptionsOf(
  hosts: HostsService,
  localHost: LocalHostSource | undefined,
): Pick<WorkbenchOptions, 'appUpdate' | 'revealLocalDataDirectory'> {
  return {
    appUpdate: appUpdateEntryOf(hosts),
    revealLocalDataDirectory: localHost?.revealDataDirectory,
  };
}

/** 这个窗口的界面系统插件版本组：窗口 id 放在 sessionStorage，Mac 客户端主进程那一侧从 preload 来。 */
// 整页重载这个窗口：版本组的整页重载、「重新载入界面」都是它
function reloadWindow(): void {
  location.reload();
}

function createWindowUiGroup(hasLocalHost: boolean): PageUiGroup {
  return createPageUiGroup({
    storage: sessionStorage,
    startup: globalThis.openatelierPageStartup,
    reload: reloadWindow,
    isPageHidden: () => document.hidden,
    hasLocalHost,
  });
}

/** 工作台建好以后，版本组的提示出在它上面，画布没得退时开它的安全模式页（需求 0265、0267）。 */
function showUiGroupIn(
  uiGroup: PageUiGroup,
  runtime: WorkbenchRuntime,
  locale: () => Locale,
): void {
  uiGroup.showNoticesIn({
    show: (notice) =>
      showUiGroupNotice(notice, { runtime, locale: locale(), reloadPage: reloadWindow }),
    openCanvasUnavailable: () => safeModeOf(runtime).open('canvas-unavailable'),
  });
}

/**
 * 内核的安全模式页（需求 0267）：跟着本机 host 的安全模式、Mac 客户端菜单的两项；回交给工作台的动作（重新载入、拷贝、
 * 「进画布」记在 sessionStorage，Mac 客户端里多重新启动、打开日志文件夹）。
 */
function installSafeMode(runtime: WorkbenchRuntime, hosts: HostsService): SafeModeActions {
  const control = safeModeOf(runtime);
  const bridge = globalThis.openatelierSafeMode;
  followSafeModeHost(hosts, { control, session: sessionStorage });
  followSafeModeMenu(bridge, control);
  return safeModeActionsOf({
    bridge,
    session: sessionStorage,
    reloadPage: reloadWindow,
    copyText: (text) => navigator.clipboard.writeText(text),
  });
}

/** 测试构建：把测试钩子挂到页面上，日志、存储故障、host 都经它看、经它改；不是测试构建（没有 `testing`）什么都不做。 */
function installTesting(
  testing: typeof Testing | undefined,
  parts: {
    readonly root: ClientRoot;
    readonly runtime: WorkbenchRuntime;
    readonly hosts: HostsService;
  },
): void {
  if (testing === undefined) {
    return;
  }
  const { root, runtime, hosts } = parts;
  testing.installTestHook(runtime, {
    logs: (type) =>
      root.logger.buffer
        .filter((message) => message.type === type)
        .map((message) => String(message.args[0])),
    faults: testing.faults,
    databaseName: WORKBENCH_DATABASE,
    hosts,
    pluginTestApis: testing.pluginTestApis,
  });
}

// 帧率读数只给开发版：动态引入，正式构建里这一段连同它的文案整个去掉
async function installDevFrameMeter(locale: () => Locale): Promise<void> {
  if (import.meta.env.DEV) {
    const { installFrameMeter } = await import('./frame-meter.ts');
    installFrameMeter(locale);
  }
}

async function start(): Promise<void> {
  const root = createClientRoot();
  logToConsole(root);
  root.provide('clipboard', createBrowserClipboard());
  const pluginTable = new PluginTable();
  // 正式构建里 MODE 是 production，这一段连同测试钩子在打包时整个去掉
  const testing = import.meta.env.MODE === 'production' ? undefined : await import('./testing.ts');
  // 页面门面的「亲手点」和打开时镜头跟不跟过去认的是同一个
  const { isUserGesture } = trackUserGestures(window);
  // 本机 host 从哪来：Mac 客户端的 preload 给的；开发页面是 pnpm dev:web 给的；都没有时这个窗口没有本机 host
  const localHost = globalThis.openatelierLocalHost ?? testing?.devLocalHost();
  const uiGroup = createWindowUiGroup(localHost !== undefined);
  const { hosts, config, pages, uiRoles } = startHosts(root, pluginTable, {
    builtIn: testing?.builtInPluginsFor(location.search) ?? [],
    isUserGesture,
    windowId: uiGroup.windowId,
    uiGroup: uiGroup.parts,
    testing: testing?.pluginTestApis,
  });
  const keyboardPlatform = keyboardPlatformOf(navigator.platform);
  const keyboard = liveKeyboard(config, keyboardPlatform);
  const fullScreen = fullScreenKeyboardOf(keyboard);
  const locale = liveLocale(config, navigator.language);
  follow(locale, setPageLanguage);
  performance.mark(STORAGE_READ_MARK);
  const platform = await createBrowserStoragePlatform({
    onError: (error) => root.logger('storage').error('编辑锁出错了', error),
  });
  const runtime = await startWorkbench({
    root,
    pluginTable,
    firstCanvas: firstCanvasOf(locale.get()),
    unreadableCanvas: unreadableCanvasOf(locale.get()),
    platform: testing?.faults.wrap(platform) ?? platform,
    app: createClientAppInfo({ version: appVersion, keyboardPlatform }),
    startupCanvas: config.get(generalConfig).startup,
    isUserGesture,
    captureFocus: captureDocumentFocus,
    uiRoles,
    ...desktopOptionsOf(hosts, localHost),
  });
  startAppearance(root, config, runtime);
  showUiGroupIn(uiGroup, runtime, locale.get);
  const safeMode = installSafeMode(runtime, hosts);
  connectLocalHost(root, hosts, localHost);
  installTesting(testing, { root, runtime, hosts });
  installFullScreen(root, fullScreen.keyboard);
  reportAppMenuCommands(runtime.shortcuts);
  await installDevFrameMeter(() => locale.get());
  mount({
    runtime,
    locale,
    platform: browserPlatform,
    keyboard,
    onRecordingChange: fullScreen.setRecording,
    onPageReady: () => uiGroup.reportPageReady(),
    safeMode,
  });
  // 测试构建编进页面的夹具先登记、要画时才起：登记和画布打开时触发的那些都做完了再标 ready
  if (testing !== undefined) {
    await pages.whenSettled();
  }
  // 冒烟测试靠它确认脚本在浏览器里真的执行完了
  document.body.dataset.ready = 'true';
}

start().catch((error: unknown) => {
  console.error('工作台没能启动', error);
});
