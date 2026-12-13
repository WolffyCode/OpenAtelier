import {
  APP_MENU_ITEMS,
  effectiveKeys,
  isFullVersion,
  matchesShortcut,
  parseVersion,
  SHELL_SHORTCUT_OWNER,
  shortcutIdOf,
  type AppMenuItem,
  type InstallRefusal,
  type KeyboardSettings,
  type KeyPress,
  type ReleaseChannel,
  type ShortcutGroup,
  type ShortcutOverrides,
} from '@openatelier/sdk';
import { KERNEL_COMMANDS } from '@openatelier/workbench/kernel-commands';
import { z } from 'zod';

/**
 * 页面和 Mac 客户端主进程之间的约定：页面在 `globalThis` 上挂一个这个名字的函数，主进程关窗口、退出应用前
 * 调它，等它返回的 Promise 结束（页面把还没写的改动写进了存储）再关，最多等 {@link FLUSH_TIMEOUT_MS}。
 * 不用 preload 和 IPC：页面是同一份浏览器代码，主进程用 `executeJavaScript` 调就够了。
 */
export const PREPARE_TO_CLOSE = 'openatelierPrepareToClose';

/** 主进程最多等页面冲刷多久。 */
export const FLUSH_TIMEOUT_MS = 2000;

/** 本机 host 的地址和这次会话的窗口凭据。 */
export interface LocalHostEndpoint {
  readonly address: string;
  readonly credential: string;
}

/**
 * 本机 host 从哪来：Mac 客户端的 preload 放在页面里的 `openatelierLocalHost`（主进程拉起或接上 host 后给出地址和凭据，
 * 重新拉起换了端口时通知），或者 `pnpm dev:web` 交给开发页面的那一份。
 * preload 开着沙箱、只能是 CommonJS，引不了这里，它在 `apps/desktop/src/preload.cjs` 里照这个形状写。
 */
export interface LocalHostSource {
  current(): Promise<LocalHostEndpoint>;
  onChange(listener: (endpoint: LocalHostEndpoint) => void): () => void;
  /**
   * 在访达里显示本机 host 的数据目录（需求 0288）：显示哪个由主进程按它拉起 host 时的目录定，页面不传路径。只有 Mac 客户端有；
   * 开发页面那一份没有，「主机 › 概览」就不出这个按钮。
   */
  readonly revealDataDirectory?: (() => void) | undefined;
}

/**
 * 用户改过的快捷键怎么到 Mac 客户端的主进程（需求 0052）：preload 放在页面里的 `openatelierKeyboard`，页面拿到覆盖表、
 * 表变了就交过去，主进程据此认全屏键；交过去之前按默认键。形状同样照写在 `apps/desktop/src/preload.cjs` 里。
 */
export interface KeyboardReceiver {
  setOverrides(overrides: ShortcutOverrides): void;
  /** 要从应用菜单手里截下来的命令（需求 0281）：登记表变了就再交一次。 */
  setAppMenuCommands(commands: readonly AppMenuCommand[]): void;
}

/** 页面交给主进程的一条要从应用菜单手里截键的命令（需求 0281）：完整 id、默认键；生效的键主进程按覆盖表算。 */
export interface AppMenuCommand {
  readonly id: string;
  readonly keys: readonly string[];
  readonly appMenu: AppMenuItem;
}

const appMenuCommandsSchema = z.array(
  z.object({ id: z.string(), keys: z.array(z.string()), appMenu: z.enum(APP_MENU_ITEMS) }),
);

/** 快捷键清单里标了 `appMenu` 的那些：不管是外壳的还是插件清单里的，页面都只按这个标记认，不认命令是谁的。 */
export function appMenuCommandsOf(groups: readonly ShortcutGroup[]): AppMenuCommand[] {
  return groups.flatMap(({ shortcuts }) =>
    shortcuts.flatMap(({ id, keys, appMenu }) =>
      appMenu === undefined ? [] : [{ id, keys, appMenu }],
    ),
  );
}

/**
 * 主进程收到的那份要截键的命令。
 * @throws 形状不对时：主进程不能拿它去认键
 */
export function parseAppMenuCommands(received: unknown): readonly AppMenuCommand[] {
  const parsed = appMenuCommandsSchema.safeParse(received);
  if (!parsed.success) {
    throw new Error(`要从应用菜单手里截的命令不对：${JSON.stringify(received)}`, {
      cause: parsed.error,
    });
  }
  return parsed.data;
}

/**
 * 主进程收到的覆盖表。
 * @throws 不是「id → 几个键」时：主进程不能拿它去认键
 */
export function parseShortcutOverrides(received: unknown): ShortcutOverrides {
  const entries: [string, unknown][] =
    typeof received === 'object' && received !== null ? Object.entries(received) : [];
  const isTable = typeof received === 'object' && received !== null && !Array.isArray(received);
  const overrides = entries.flatMap(([id, keys]): [string, readonly string[]][] =>
    Array.isArray(keys) && keys.every((key) => typeof key === 'string') ? [[id, keys]] : [],
  );
  if (!isTable || overrides.length !== entries.length) {
    throw new Error('页面交过来的快捷键覆盖表不对');
  }
  return Object.fromEntries(overrides);
}

/**
 * Mac 客户端窗口的底色（需求 0103）：preload 放在页面里的 `openatelierWindow`，页面每次贴完外观把外框色交过去，
 * 主进程换窗口底色、记下来，下次建窗口先用它，页面画出来之前不白一下。形状同样照写在 `apps/desktop/src/preload.cjs` 里。
 */
export interface WindowReceiver {
  setBackgroundColor(color: string): void;
}

const BACKGROUND_COLOR = /^#[0-9a-f]{6}$/i;

/**
 * 主进程收到的窗口底色。
 * @throws 不是 `#rrggbb` 时：主进程不能拿它去设窗口
 */
export function parseBackgroundColor(received: unknown): string {
  if (typeof received !== 'string' || !BACKGROUND_COLOR.test(received)) {
    throw new Error('页面交过来的窗口底色不对');
  }
  return received;
}

/**
 * 软件更新（需求 0226、0227）：preload 放在页面里的 `openatelierAppUpdate`，形状同样照写在 `apps/desktop/src/preload.cjs` 里。
 * 浮岛的更新面板调 `install`、`swapBack`：装不了回原因；装得了应用就退出，这次调用不再有回音。位置不对、没有上一个版本时
 * 调 `revealApp`（在访达里显示运行中的应用）、`openReleasesPage`（浏览器里打开 GitHub 的 release 页面）。
 * 应用菜单点了「检查更新…」，主进程经 `onOpenPanel` 通知页面打开更新面板。
 * 页面入口把它交给内核时由类型检查对上 sdk 的 `AppUpdateDesktopActions`。
 */
export interface AppUpdateBridge {
  install(version: string): Promise<InstallRefusal | undefined>;
  swapBack(): Promise<InstallRefusal | undefined>;
  revealApp(): void;
  openReleasesPage(): void;
  onOpenPanel(listener: () => void): () => void;
}

/**
 * 页面起来的几个时刻（需求 0226、0265）：preload 放在页面里的 `openatelierPageStartup`，形状同样照写在
 * `apps/desktop/src/preload.cjs` 里。
 * - `reportPageReady`：内核页面的根第一次提交了（后面画的是画布还是安全模式页都算），主进程据此判新换上的软件「起好了」；带上
 *   这个窗口的 id，报画布可疑时用。
 * - `awaitCanvasFirstFrame`：这个窗口的版本组里有画布，主进程从现在起在窗口看得见时计 15 秒。
 * - `reportCanvasFirstFrame`：画布报了第一帧，主进程不再计时。
 */
export interface PageStartupBridge {
  reportPageReady(windowId: string): void;
  awaitCanvasFirstFrame(): void;
  reportCanvasFirstFrame(): void;
  /**
   * 主进程判画布可疑、报给 host 以后，把 host 的回答交给页面（需求 0267）：`shouldReload` 为真时页面先出一句提示再自己重载，
   * 为假时把画布交给安全模式页。返回退订的函数。
   */
  onCanvasSuspect(listener: (shouldReload: boolean) => void): () => void;
}

/** Mac 客户端主进程和安全模式页之间的口子（需求 0267）：菜单的两项发给页面，重新启动、打开日志文件夹发给主进程。 */
export interface SafeModeBridge {
  /** 菜单「插件恢复…」。返回退订的函数。 */
  onOpen(listener: () => void): () => void;
  /** 菜单「设置…」：跟按 ⌘, 同一条路。返回退订的函数。 */
  onOpenSettings(listener: () => void): () => void;
  /** 整个重开应用：`isSafeMode` 为真是以安全模式重开。 */
  restart(isSafeMode: boolean): void;
  openLogFolder(): void;
}

declare global {
  // 主进程按名字找它；页面没有 DOM 以外的入口，只能挂在 globalThis 上
  var openatelierPrepareToClose: (() => Promise<void>) | undefined;
  // Mac 客户端的 preload 经 contextBridge 放进来；浏览器页面里没有
  var openatelierLocalHost: LocalHostSource | undefined;
  var openatelierKeyboard: KeyboardReceiver | undefined;
  var openatelierWindow: WindowReceiver | undefined;
  var openatelierAppUpdate: AppUpdateBridge | undefined;
  var openatelierPageStartup: PageStartupBridge | undefined;
  var openatelierSafeMode: SafeModeBridge | undefined;
}

/** 外壳全屏键的完整 id。 */
export const FULL_SCREEN_SHORTCUT_ID = shortcutIdOf(
  SHELL_SHORTCUT_OWNER,
  KERNEL_COMMANDS.toggleFullScreen.name,
);

/**
 * 这次按键是不是外壳的全屏键（需求 0025）。Mac 客户端主进程在页面之前截下它、切原生全屏：跟点绿灯是同一个状态，
 * 全屏时 Esc 照旧交给页面。不让页面用网页全屏：网页全屏时 Esc 被拿去退出全屏，点绿灯进的全屏页面也看不出来、退不掉。
 * 它在页面的按键分发之前就被截下，里层的快捷键盖不住它（需求 0045）。
 */
export function isFullScreenShortcut(press: KeyPress, keyboard: KeyboardSettings): boolean {
  const keys = effectiveKeys(
    FULL_SCREEN_SHORTCUT_ID,
    KERNEL_COMMANDS.toggleFullScreen.keys,
    keyboard.overrides,
  );
  return keys.some((key) => matchesShortcut(key, press, keyboard.platform));
}

/**
 * 应用菜单里会抢键的几项本来的键（Electron 默认菜单的「放大」「缩小」「实际大小」，需求 0281 一审 M2）：只有这些键才要截。
 * 用户把缩放改到别的键时菜单本来就不抢，不用截；插件写错项、写别的键也吞不掉 ⌘Q、⌘C 这类。
 */
const APP_MENU_KEYS: Readonly<Record<AppMenuItem, readonly string[]>> = {
  zoomIn: ['Meta+=', 'Meta+Shift+='],
  zoomOut: ['Meta+-'],
  zoomReset: ['Meta+0'],
};

/**
 * 这次按键是不是页面要从应用菜单手里截下来的（需求 0189、0281）：比如画布缩放的 ⌘= ⌘- ⌘0，不截的话 Electron 默认菜单的
 * 「放大」「缩小」「实际大小」会把整页缩放掉。主进程碰到它们时让应用菜单这一下不接，按键照常交给页面。按键要既是命令
 * 此刻生效的键（认用户改过的），又是它标的那一项菜单本来的键，才截。
 */
export function isAppMenuShortcut(
  press: KeyPress,
  keyboard: KeyboardSettings,
  commands: readonly AppMenuCommand[],
): boolean {
  const matches = (key: string): boolean => matchesShortcut(key, press, keyboard.platform);
  return commands.some((command) => {
    const isMenuKey = APP_MENU_KEYS[command.appMenu].some(matches);
    return isMenuKey && effectiveKeys(command.id, command.keys, keyboard.overrides).some(matches);
  });
}

/** 页面产物目录里的 app.json（需求 0182）：构建时写下，主进程从这里读版本和应用身份，装好的应用不再调 git。 */
export const APP_INFO_FILE = 'app.json';
/** 打包脚本经这个环境变量把发版钥匙（{@link ReleaseKeys}，一行 JSON）交给页面构建，构建写进 app.json。 */
export const RELEASE_KEYS_VARIABLE = 'OPENATELIER_RELEASE_KEYS';
/** app.json 的格式号：字段改了就加一，读的一方不认旧的。 */
export const APP_INFO_FORMAT = 2;

/**
 * 一个通道打包出来的应用叫什么、包名是什么、host 数据放哪。包名跟签名证书一起决定「系统认不认得是同一个应用」，
 * 定了就**永远不改**：改了等于换了一个应用，授权全部重来、要手动重装。
 */
export interface AppIdentity {
  readonly appName: string;
  readonly bundleId: string;
  /** host 数据目录在用户主目录下的名字。 */
  readonly hostHomeName: string;
}

/**
 * 每个通道打包出来的应用身份，只此一份：页面构建写进 app.json，发布流水线写总清单正文（第一次安装、换包断了怎么恢复）
 * 也从这里取应用名和数据目录。没打包的开发版不用这张表，见 Mac 客户端。
 */
export const RELEASE_IDENTITIES: Readonly<Record<ReleaseChannel, AppIdentity>> = {
  // 本机、功能分支上打的包：不发布、不查更新，跟 beta 分开放
  alpha: {
    appName: 'OpenAtelier Alpha',
    bundleId: 'com.wolffycode.openatelier.alpha',
    hostHomeName: '.openatelier-alpha',
  },
  beta: {
    appName: 'OpenAtelier Beta',
    bundleId: 'com.wolffycode.openatelier.beta',
    hostHomeName: '.openatelier-beta',
  },
  release: {
    appName: 'OpenAtelier',
    bundleId: 'com.wolffycode.openatelier',
    hostHomeName: '.openatelier',
  },
};

/** 正式签名的包认的发版钥匙：`scripts/release/signing.json` 的公开部分，打包时抄进来，软件自己更新时用（需求 0225）。 */
export interface ReleaseKeys {
  /** 签名证书的 SHA-1 指纹：新包要满足「包名 + 这张证书」才装。 */
  readonly certificateSha1: string;
  /** 清单公钥：Ed25519 原始 32 字节的 base64，只认它签的总清单。 */
  readonly indexPublicKey: string;
}

/** app.json 的内容。 */
export interface AppBuildInfo {
  readonly format: number;
  /** 完整版本号，比如 `0.3.1-beta`、`0.3.1-alpha+1a2b3c4d`。 */
  readonly version: string;
  readonly channel: ReleaseChannel;
  /** 构建时的提交号前 8 位。 */
  readonly commit: string;
  readonly builtAt: string;
  readonly identity: AppIdentity;
  /** 对客户端内核（页面）的插件接口级别：发布时按它和 {@link hostPluginApi} 算插件的 `minApp`。 */
  readonly pluginApi: { readonly level: number; readonly minLevel: number };
  /**
   * 对主机内核的插件接口级别（需求 0249）。0249 以前构建的包没有：换包以后「上一个版本」还是那样的包，读它的 app.json
   * 不能因为少这一项就读不出（不然退不回去），所以只加不改、格式号不变。
   */
  readonly hostPluginApi?: { readonly level: number; readonly minLevel: number };
  /** 数据格式号：更新前据此提示「画布布局会清空」。 */
  readonly dataFormats: { readonly canvas: number };
  /** 只有测试构建是 true：认测试用的环境变量。发给用户的包一律 false。 */
  readonly hasTestHooks: boolean;
  /** 只有正式签名的包有；开发版和 ad-hoc 签的 alpha 包是 null，不查更新。 */
  readonly releaseKeys: ReleaseKeys | null;
}

function fieldOf(value: unknown, path: readonly string[]): unknown {
  let current = value;
  for (const key of path) {
    current =
      typeof current === 'object' && current !== null ? Reflect.get(current, key) : undefined;
  }
  return current;
}

const STRING_FIELDS = [
  ['commit'],
  ['builtAt'],
  ['identity', 'appName'],
  ['identity', 'bundleId'],
  ['identity', 'hostHomeName'],
] as const;
const NUMBER_FIELDS = [
  ['pluginApi', 'level'],
  ['pluginApi', 'minLevel'],
  ['dataFormats', 'canvas'],
] as const;

/** 版本号要是完整的（带通道）；通道要跟版本号里写的一样，所以也只能是那三个之一。 */
function badVersionFields(value: unknown): string[][] {
  const version = fieldOf(value, ['version']);
  if (typeof version !== 'string' || !isFullVersion(version)) {
    return [['version']];
  }
  return parseVersion(version).channel === fieldOf(value, ['channel']) ? [] : [['channel']];
}

function badHostPluginApiFields(value: unknown): string[][] {
  if (fieldOf(value, ['hostPluginApi']) === undefined) {
    return [];
  }
  return (['level', 'minLevel'] as const)
    .filter((key) => typeof fieldOf(value, ['hostPluginApi', key]) !== 'number')
    .map((key) => ['hostPluginApi', key]);
}

function badReleaseKeysFields(value: unknown): string[][] {
  const releaseKeys = fieldOf(value, ['releaseKeys']);
  if (releaseKeys === null) {
    return [];
  }
  return (['certificateSha1', 'indexPublicKey'] as const)
    .filter((key) => typeof fieldOf(releaseKeys, [key]) !== 'string')
    .map((key) => ['releaseKeys', key]);
}

/** app.json 里缺了或者类型不对的字段，按 `a.b` 写；格式号不对算 `format`。 */
function badAppInfoFields(value: unknown): string[] {
  const badFields = [
    ...badVersionFields(value),
    ...STRING_FIELDS.filter((path) => typeof fieldOf(value, path) !== 'string'),
    ...NUMBER_FIELDS.filter((path) => typeof fieldOf(value, path) !== 'number'),
    ...badHostPluginApiFields(value),
    ...(typeof fieldOf(value, ['hasTestHooks']) === 'boolean' ? [] : [['hasTestHooks']]),
    ...badReleaseKeysFields(value),
    ...(fieldOf(value, ['format']) === APP_INFO_FORMAT ? [] : [['format']]),
  ];
  return badFields.map((path) => path.join('.'));
}

function isAppBuildInfo(value: unknown): value is AppBuildInfo {
  return badAppInfoFields(value).length === 0;
}

/**
 * 读 app.json 的内容。格式号不认识、少了哪一项都不猜：这个文件跟软件一起构建，它不对就是构建出了错。
 * @throws 不是 JSON、格式号不对、少了字段或类型不对时
 */
export function parseAppBuildInfo(text: string): AppBuildInfo {
  const value: unknown = JSON.parse(text);
  if (!isAppBuildInfo(value)) {
    const names = badAppInfoFields(value).join('、');
    throw new Error(
      `${APP_INFO_FILE} 格式不对（要 format ${String(APP_INFO_FORMAT)}），不对的字段：${names}`,
    );
  }
  return value;
}
