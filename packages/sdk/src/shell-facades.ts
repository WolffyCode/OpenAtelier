// 内核页面侧不带 DOM 的门面的接口（需求 0283、0284、0270、0291）：插件表和市场、外观、安全模式页、配置、主机、软件更新。模型也要用（设置的模型、以后插件的
// 模型都按不带 DOM 的 core 编），所以接口放 sdk，不放 ui
import {
  shellAppearanceRules,
  shellClientAppUpdateRules,
  shellClientConfigRules,
  shellHostsRules,
  shellPluginMarketRules,
  shellSafeModeRules,
  type AppUpdateState,
  type ConfirmCard,
  type DisplayText,
  type HostId,
  type PluginKind,
  type PluginList,
  type pluginsContract,
  type RpcInput,
  type RpcOutput,
  type SettingsContribution,
} from '@openatelier/protocol';
import type { ResolvedAppearance } from './appearance.ts';
import type { ConfigStore } from './config.ts';
import type { HostConnectionInfo, HostConnectionState } from './hosts.ts';
import type { ThemeDefinition } from './theme.ts';
import { pageContractOf } from './page-contract.ts';
import type { WithHost } from './hosts.ts';

type Methods = typeof pluginsContract.methods;

/**
 * `openatelier.shell/plugins` 的方法里，页面上「界面插件」页和安全模式页用的（不含只给页面内核的 `activate`、`reportPageStart`）。
 * 插件表门面按它转发。
 */
export type PluginMarketMethod = Exclude<keyof Methods, 'activate' | 'reportPageStart'>;

/**
 * 页面这一侧看到的本机 host 的插件市场：`hostId` 是跟着的那台（还没连上是 null），`list` 是插件列表（还没收到开场是
 * undefined），`cards` 是等确认的确认卡。是页面上拼出来的样子，不是线上的格式，所以跟门面放在一起（0283 审核 S4）。
 */
export interface PluginMarketView {
  readonly hostId: HostId | null;
  readonly list: PluginList | undefined;
  readonly cards: readonly ConfirmCard[];
}

/** 还没连上本机 host 时的插件市场：没有列表、没有确认卡。 */
export const PLUGIN_MARKET_NOT_CONNECTED: PluginMarketView = {
  hostId: null,
  list: undefined,
  cards: [],
};

/** 一个登记着的插件在清单里往设置挂的页、子页、节（需求 0270）：设置建左栏、搜索只读这些，不叫醒插件。 */
export interface PluginSettingsTabs {
  readonly pluginId: string;
  readonly kind: PluginKind;
  /** 插件列表里它的名字；列表里没有它就是它的 id。 */
  readonly name: DisplayText;
  readonly tabs: readonly SettingsContribution[];
}

/**
 * 内核的插件表和市场 `openatelier.shell/plugin-market`（需求 0283）：跟着本机 host 的插件列表和确认卡，往它发装、更新、退回、
 * 停用这些操作。设置的「界面插件」页和安全模式页都经它，只有一份。
 */
export interface PluginMarketApi {
  /** 此刻的样子；没变时是同一个对象。 */
  view(): PluginMarketView;
  /** 市场、插件表变了就通知；回取消的函数。 */
  subscribe(listener: () => void): () => void;
  /** 登记着的插件在清单里往设置挂的条目，按登记先后（需求 0270）；没写的插件不列。 */
  settingsTabs(): readonly PluginSettingsTabs[];
  /**
   * 调本机 host 上 `openatelier.shell/plugins` 的一个方法；契约写了要亲手点的，不在点击、按键里就不发。
   * @throws {@link RemoteError}：还没连上（`UNAVAILABLE`）；要亲手点却不在点击里（`PERMISSION_DENIED`）；host 回的错误
   */
  call<Name extends PluginMarketMethod>(
    method: Name,
    input: WithHost<RpcInput<Methods[Name]>>,
  ): Promise<RpcOutput<Methods[Name]>>;
}

/** 插件表和市场的契约。 */
export const pluginMarketContract = pageContractOf<PluginMarketApi>(shellPluginMarketRules);

/** 内核的外观 `openatelier.shell/appearance`（需求 0283）：登记着的主题、现在的外观（设置的「外观」页和搜索用）。 */
export interface AppearanceApi {
  /** 登记着的主题，按登记先后。 */
  themes(): readonly ThemeDefinition[];
  /** 现在的外观；没变时是同一个对象。 */
  current(): ResolvedAppearance;
  /** 主题表、外观哪个变了都通知；回取消的函数。 */
  subscribe(listener: () => void): () => void;
}

/** 外观的契约。 */
export const appearanceContract = pageContractOf<AppearanceApi>(shellAppearanceRules);

/** 为什么开安全模式页：先只有「设置入口不在」（没人担设置，或者担设置的插件没起来）。 */
export type SafeModeOpenReason = 'settings-missing';

/**
 * 内核的安全模式页 `openatelier.shell/safe-mode`（需求 0283）：设置入口不在时，要经设置做的事改开它。页还是内核画、内核管的，这里
 * 只能开。
 */
export interface SafeModeApi {
  open(reason: SafeModeOpenReason): void;
}

/** 安全模式页的契约。 */
export const safeModeContract = pageContractOf<SafeModeApi>(shellSafeModeRules);

/**
 * 配置的契约（需求 0284）：接口就是页面的 {@link ConfigStore}。现在只跟着本机 host；`forHost` 给别的主机抛「要等多主机那一版」。
 */
export const clientConfigContract = pageContractOf<ConfigStore>(shellClientConfigRules);

/** 一台主机握手时报的（需求 0288）：设置的「主机 › 概览」照它写。 */
export interface HostOverview {
  /** 软件的完整版本号。 */
  readonly version: string;
  /** 这台主机是不是以安全模式起的。 */
  readonly isSafeMode: boolean;
  /** 数据目录，给人看的。 */
  readonly dataDirectory: string;
  /** 这台电脑叫什么（需求 0300）：Mac 上是用户给电脑起的名字。只给界面显示，不写进日志、诊断信息、拷贝出去的文字。 */
  readonly name: string;
  /** 两侧的插件接口级别。 */
  readonly pluginApi: NonNullable<HostConnectionInfo['pluginApi']>;
}

/**
 * 主机（需求 0270、0288）：这个客户端连着的几台主机此刻怎样。按 hostId 问，不写死本机，留着连几台的口子。跑着的后台不在这里：
 * 插件列表归插件表门面。
 */
export interface HostsApi {
  /** 本机 host 的 id；还没连上过本机 host 时是 `null`。 */
  localId(): HostId | null;
  /** 登记过、连上过（报了 hostId）的主机，按登记的先后（需求 0303：设置的主机下拉列它们）；还没连上过的没有 id，不在里面。 */
  hostIds(): readonly HostId[];
  /** 这台主机的连接此刻怎样；没连上过报这个 id 的主机是 `undefined`。 */
  state(hostId: HostId): HostConnectionState | undefined;
  /** 哪台主机的连接变了、登记或撤掉了主机，就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void;
  /** 这台主机握手时报的版本、安全模式、数据目录、接口级别；没连上过是 `undefined`。断线保留。 */
  overview(hostId: HostId): HostOverview | undefined;
  /** 能不能在访达里显示这台主机的数据目录：本机、而且在 Mac 客户端里。 */
  canRevealDataDirectory(hostId: HostId): boolean;
  /**
   * 在访达里显示这台主机的数据目录：显示哪个由 Mac 客户端主进程定，页面不传路径。
   * @throws {@link RemoteError}（`UNAVAILABLE`）：不是本机、不在 Mac 客户端里
   */
  revealDataDirectory(hostId: HostId): void;
}

/** 主机的契约。 */
export const hostsContract = pageContractOf<HostsApi>(shellHostsRules);

/** 软件更新该不该提醒（需求 0227）：不提醒、主题色小圆点、警告色小圆点。 */
export type AppUpdateSignal = 'none' | 'info' | 'warning';

/** 页面这一侧看到的软件更新：还没连上本机 host 时 `state` 是 undefined。 */
export interface AppUpdateView {
  readonly state: AppUpdateState | undefined;
  readonly signal: AppUpdateSignal;
  /**
   * 装发现的、下好的那一版，画布布局会不会清空（需求 0291）：那一版的画布格式号跟这个客户端的不一样就清空。内核算好给，插件拿不到
   * 格式号；没发现新版时是假。确认那一步照它写「画布布局会清空」。
   */
  readonly isCanvasClearedByInstall: boolean;
  /** 回到上一个版本，画布布局会不会清空：同上；没留上一个版本时是假。 */
  readonly isCanvasClearedBySwapBack: boolean;
}

/** 还没连上本机 host：没有状态，不提醒，没有要换过去的版本。 */
export const APP_UPDATE_NOT_CONNECTED: AppUpdateView = {
  state: undefined,
  signal: 'none',
  isCanvasClearedByInstall: false,
  isCanvasClearedBySwapBack: false,
};

/** 装不了、退不回的原因，给人看的一句话（Mac 客户端主进程照原话给）。 */
export interface InstallRefusal {
  readonly reason: string;
}

/**
 * 只有 Mac 客户端主进程做得了的（需求 0226、0227）：装得了应用就退出，这次调用不再有回音；装不了回原因。页面入口把桌面桥交给内核
 * 时就是这个形状。
 */
export interface AppUpdateDesktopActions {
  /** 装已下好的这一版。 */
  install(version: string): Promise<InstallRefusal | undefined>;
  /** 回到上一个版本。 */
  swapBack(): Promise<InstallRefusal | undefined>;
  /** 在访达里显示运行中的应用（没拖进「应用程序」时让人拖）。 */
  revealApp(): void;
  /** 在浏览器里打开下载页（写不进「应用程序」、没有上一个版本时去手动下载）。 */
  openReleasesPage(): void;
}

/**
 * 软件更新 `openatelier.shell/client-app-update`（需求 0291）：跟着本机 host 的更新状态和该不该提醒，检查、下载这些转给 host；
 * Mac 客户端主进程做的那几样（{@link AppUpdateDesktopActions}）也经它，浏览器页面里没有（{@link AppUpdateApi.canInstall} 是假）。
 * 侧边栏齿轮上的小点、设置的「关于」读的都是这一份，跟浮岛的更新面板是同一个内核服务。
 *
 * 两种失败不一样：门面拒（调用方的种类不在 `allow` 里、要亲手点却不在点击按键里，`PERMISSION_DENIED`）在调用那一下同步抛，跟所有
 * 页面侧门面一样，是调用方写错了；做不了（没连上本机 host、浏览器页面里没有桌面桥，`UNAVAILABLE`）和 host 回的错，回 Promise
 * 的方法回失败的 Promise，照常 `.catch` 接，不回 Promise 的（在访达中显示、打开下载页）同步抛。
 */
export interface AppUpdateApi extends AppUpdateDesktopActions {
  /** 此刻的样子；没变时是同一个对象。 */
  view(): AppUpdateView;
  /** 变了就调 `listener`；返回取消的函数。 */
  subscribe(listener: () => void): () => void;
  /**
   * 查一次。`isManual` 是你点的：结果都写进状态（定时查的只在有新版本时改）。下面几个同样转给本机 host。
   * @throws {@link RemoteError}：还没连上本机 host（`UNAVAILABLE`）；host 回的错误
   */
  check(isManual: boolean): Promise<void>;
  /** 下载发现的新版本：要在你亲手点的那一下里调（需求 0245「点了『更新』才下载」）。 */
  download(): Promise<void>;
  cancelDownload(): Promise<void>;
  retry(): Promise<void>;
  /** 跳过这一版：以后不再提示它，直到有更新的。 */
  skip(version: string): Promise<void>;
  /** 关掉「已经是最新」、不带版本的失败、一次性提示和上次换包的结果。 */
  dismiss(): Promise<void>;
  /**
   * 这个窗口做不做得了装、退回、在访达中显示、打开下载页：Mac 客户端里是真；浏览器页面里是假，那几样调了回 `UNAVAILABLE`。
   * 装、退回只在你亲手点的那一下里放行，不在就同步抛 `PERMISSION_DENIED`。
   */
  canInstall(): boolean;
}

/** 软件更新的契约。 */
export const clientAppUpdateContract = pageContractOf<AppUpdateApi>(shellClientAppUpdateRules);
