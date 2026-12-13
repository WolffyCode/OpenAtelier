// 内核页面侧不带 DOM 的门面的接口（需求 0283、0284、0270）：插件表和市场、外观、安全模式页、配置、主机。模型也要用（设置的模型、以后插件的
// 模型都按不带 DOM 的 core 编），所以接口放 sdk，不放 ui
import {
  shellAppearanceRules,
  shellClientConfigRules,
  shellHostsRules,
  shellPluginMarketRules,
  shellSafeModeRules,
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
import type { HostConnectionState } from './hosts.ts';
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
  /** 登记着的插件在清单里往设置挂的条目，按登记先后（1.1，需求 0270）；没写的插件不列。 */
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

/**
 * 主机（需求 0270）：这个客户端连着的几台主机此刻怎样。按 hostId 问，不写死本机，留着连几台的口子；版本、安全模式、跑着的后台
 * 这些概览内容由 0288 往里加。只读。
 */
export interface HostsApi {
  /** 本机 host 的 id；还没连上过本机 host 时是 `null`。 */
  localId(): HostId | null;
  /** 这台主机的连接此刻怎样；没连上过报这个 id 的主机是 `undefined`。 */
  state(hostId: HostId): HostConnectionState | undefined;
  /** 哪台主机的连接变了、登记或撤掉了主机，就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void;
}

/** 主机的契约。 */
export const hostsContract = pageContractOf<HostsApi>(shellHostsRules);
