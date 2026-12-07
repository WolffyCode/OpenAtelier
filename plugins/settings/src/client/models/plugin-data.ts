import {
  CONTRIBUTION_KINDS,
  isChannelAheadOf,
  isFullVersion,
  isPluginDiagnosticCode,
  isStoppedByHost,
  parseVersion,
  PLUGIN_MAX_FAILURES,
  type ContributionKindName,
  type InstalledPlugin,
  type PluginDiagnosticCode,
  type ReleaseChannel,
} from '@openatelier/sdk';

// 「已安装」的列表和详情要画什么：从 `ctx.installedPlugins` 的一项算出来的纯数据，视图只负责画（需求 0111）

/** 插件的显示名：一个字符串，或者中英各一份。 */
export type PluginName = InstalledPlugin['name'];

/** 一条诊断：码是开放的字符串，认不认识由画的人查表。 */
export type PluginReason = InstalledPlugin['diagnostics'][number];

/** 软件这一边的事实：通道（比较「比软件更前」）和插件接口级别。 */
interface AppFacts {
  readonly channel: ReleaseChannel;
  readonly api: number;
}

/** 画一行要知道的、不在插件那一项里的事。 */
export interface ListFacts {
  /** 本机 host 现在在不在线：启用、停用都要经它写配置。 */
  readonly isHostOnline: boolean;
  /** 配置（`config/plugins.json`）里这个插件写了停用没有：开关显示的就是它，不按状态推。 */
  readonly isDisabledInConfig: (pluginId: string) => boolean;
}

/** 画详情要知道的：同一行的那些，加上软件这一边的。 */
interface DetailFacts extends ListFacts {
  readonly app: AppFacts;
}

const SYSTEM_ROLE = 'system';
// host 报来的状态里，这个模型要按它做不同事的几种（别的状态原样带着）
const STATE = {
  running: 'running',
  failed: 'failed',
  incompatible: 'incompatible',
  waiting: 'waiting',
  disabled: 'disabled',
  safeMode: 'safe-mode',
} as const;
const HOST_SERVICE = 'remote';

/** 列表里的一行。 */
export interface PluginRow {
  readonly id: string;
  readonly name: PluginName;
  readonly icon: string | undefined;
  readonly version: string;
  readonly role: string;
  readonly state: string;
  /**
   * 开关是开的。开关是「主人选没选用它」，状态是「它现在实际怎样」：host 报了的非系统插件，不论什么状态，开关都显示
   * 配置里的值（没写就是开着）——不兼容、清单装不了、安全模式下，host 不看配置就先报状态，按状态推会推错。host 没报的
   * 插件（页面独有的）没有配置可看，按页面自己的状态。
   */
  readonly isOn: boolean;
  /** 系统插件不能停用：没有开关，画一个「锁定」。 */
  readonly isLocked: boolean;
  /**
   * 开关现在点得动：本机 host 报了它、host 在线，不是系统插件。不论什么状态都点得动：host 照样写配置，起不起、停不停
   * 看当时的状态（安全模式、不兼容的只改配置）；host 没报的插件（页面独有的）没处写配置，点了只会回「没有这个插件」。
   */
  readonly canToggle: boolean;
}

/** 列表里的一行。 */
export function pluginRowOf(plugin: InstalledPlugin, facts: ListFacts): PluginRow {
  const isLocked = plugin.role === SYSTEM_ROLE;
  const isShownFromConfig = plugin.host !== null && !isLocked;
  return {
    id: plugin.id,
    name: plugin.name,
    icon: plugin.icon,
    version: plugin.version,
    role: plugin.role,
    state: plugin.state,
    isOn: isShownFromConfig
      ? !facts.isDisabledInConfig(plugin.id)
      : plugin.state !== STATE.disabled,
    isLocked,
    canToggle: facts.isHostOnline && plugin.host !== null && !isLocked,
  };
}

/** 详情顶上的一条提示：按状态来，写出原因。 */
export type DetailAlert =
  | {
      readonly kind: 'failed';
      readonly reasons: readonly PluginReason[];
      readonly failures: number;
    }
  | { readonly kind: 'incompatible'; readonly reasons: readonly PluginReason[] }
  | { readonly kind: 'waiting'; readonly reasons: readonly PluginReason[] }
  | { readonly kind: 'disabled' }
  | { readonly kind: 'safe-mode' }
  | { readonly kind: 'unknown'; readonly state: string };

// 每种状态的提示里列哪些诊断；本机不认识的码（更新的 host 记的）也列，原样显示
const FAILED_CODES: readonly PluginDiagnosticCode[] = [
  'apply-failed',
  'load-failed',
  'invalid-manifest',
  'reserved-namespace',
  'service-not-owned',
  'undeclared-component',
];
const INCOMPATIBLE_CODES: readonly PluginDiagnosticCode[] = [
  'api-too-new',
  'api-too-old',
  'format-too-new',
  'format-too-old',
];
const WAITING_CODES: readonly PluginDiagnosticCode[] = ['waiting-for-service', 'missing-service'];

function reasonsOf(
  plugin: InstalledPlugin,
  codes: readonly PluginDiagnosticCode[],
): readonly PluginReason[] {
  return plugin.diagnostics.filter(
    ({ code }) => !isPluginDiagnosticCode(code) || codes.some((known) => known === code),
  );
}

/** 详情顶上的提示：没毛病（运行中）的是空的。 */
export function alertsOf(plugin: InstalledPlugin): readonly DetailAlert[] {
  switch (plugin.state) {
    case STATE.running:
      return [];
    case STATE.failed:
      return [
        {
          kind: 'failed',
          reasons: reasonsOf(plugin, FAILED_CODES),
          failures: plugin.host?.failures ?? 0,
        },
      ];
    case STATE.incompatible:
      return [{ kind: 'incompatible', reasons: reasonsOf(plugin, INCOMPATIBLE_CODES) }];
    case STATE.waiting:
      return [{ kind: 'waiting', reasons: reasonsOf(plugin, WAITING_CODES) }];
    case STATE.disabled:
      return [{ kind: 'disabled' }];
    case STATE.safeMode:
      return [{ kind: 'safe-mode' }];
    default:
      return [{ kind: 'unknown', state: plugin.state }];
  }
}

/** 连续失败的次数到了上限：host 不再自动重起，要主人点「重新加载」。 */
export function isRetryExhausted(failures: number): boolean {
  return failures >= PLUGIN_MAX_FAILURES;
}

/** 「会加的东西」里的一项：哪一种、几个。 */
export interface AddedKind {
  readonly kind: ContributionKindName;
  readonly count: number;
}

const KIND_NAMES = Object.keys(CONTRIBUTION_KINDS).filter(isContributionKindName);

function isContributionKindName(name: string): name is ContributionKindName {
  return Object.hasOwn(CONTRIBUTION_KINDS, name);
}

/**
 * 插件会加哪些东西：每一种贡献取「实际登记的」和「清单声明的」里多的那个数，这样起着的按实际登记的算，停着的也看得到
 * 清单里声明的组件；没有的种类不列。
 */
export function addedKindsOf(plugin: InstalledPlugin): readonly AddedKind[] {
  return KIND_NAMES.map((kind) => ({
    kind,
    count: Math.max(plugin.registered[kind]?.length ?? 0, plugin.declared[kind]?.length ?? 0),
  })).filter(({ count }) => count > 0);
}

/** 插件用到的服务：它 `inject` 的，加上有后台半的就是在 host 上跑代码。 */
export function servicesOf(plugin: InstalledPlugin): readonly string[] {
  const hostService = plugin.host?.hasHost === true ? [HOST_SERVICE] : [];
  return [...new Set([...plugin.inject, ...hostService])];
}

/** 两半的状态不一样时分开写：前端是页面这边的，host 是本机 host 报的。 */
interface HalvesState {
  readonly client: string;
  readonly host: string;
}

/**
 * 重新加载为什么灰着：`disabled` 停用着（配置里是停用），`safe-mode` 安全模式下第三方插件不启动，`incompatible` 跟这个
 * 版本的软件不兼容，`not-installed` 没装上（清单读不出、冒用命名空间这类，后台半一次都没跑过）。
 */
export type ReloadBlock = 'disabled' | 'safe-mode' | 'incompatible' | 'not-installed';

/** 详情卡要画的。 */
export interface PluginDetail extends PluginRow {
  /** 重新加载点得动：没有灰掉的原因，host 报了它的还要 host 在线（页面独有的只重起前端半，不经 host）。 */
  readonly canReload: boolean;
  /** 重新加载灰着的原因；按「停用、安全模式、不兼容、没装上」的顺序，第一条成立的；没有就是 `null`。 */
  readonly reloadBlock: ReloadBlock | null;
  /** 版本号的通道比软件的更前（描边突出，旁边写一句）。 */
  readonly isAheadOfApp: boolean;
  /** 清单里写的要第几级插件接口；页面没有它的清单（只有后台半的）时没有，这一行不画。 */
  readonly requiredApi: number | undefined;
  readonly appChannel: ReleaseChannel;
  readonly appApi: number;
  readonly addedKinds: readonly AddedKind[];
  readonly services: readonly string[];
  /** 出厂的（系统、自带）写「出厂」，第三方写「本地」；不认识的角色不画这一行。 */
  readonly source: 'bundled' | 'local' | null;
  readonly halves: HalvesState | null;
  readonly alerts: readonly DetailAlert[];
}

// 第 ② 步没有安装来源的记录：看角色，出厂清单里的是出厂的，不在里面的是自己放进来的
const SOURCE_BY_ROLE: Readonly<Record<string, 'bundled' | 'local'>> = {
  system: 'bundled',
  builtin: 'bundled',
  'third-party': 'local',
};

// 角色是 host 报来的任意字符串：只认表里自己写的，`constructor` 这类原型上的名字不算
function sourceOfRole(role: string): 'bundled' | 'local' | null {
  return Object.hasOwn(SOURCE_BY_ROLE, role) ? (SOURCE_BY_ROLE[role] ?? null) : null;
}

function isAheadOfApp(version: string, app: AppFacts): boolean {
  return isFullVersion(version) && isChannelAheadOf(parseVersion(version).channel, app.channel);
}

function halvesOf(plugin: InstalledPlugin): HalvesState | null {
  const { clientState, host } = plugin;
  const isHostStopping = host !== null && isStoppedByHost(host.state);
  if (clientState === null || host === null || isHostStopping || clientState === host.state) {
    return null;
  }
  return { client: clientState, host: host.state };
}

/**
 * 重新加载灰掉的原因，按顺序判，第一条成立的就是。host 没报的插件（页面独有的）只看页面自己是不是停着；其余状态
 * （运行中、等服务、跑起来以后失败的、不认识的）都亮着，交给 host 判。「没装上」看 host 报的连续失败次数：跑起来失败过
 * 的至少是 1，清单装不了的从来没跑过。
 */
function reloadBlockOf(plugin: InstalledPlugin, facts: ListFacts): ReloadBlock | null {
  const { host } = plugin;
  if (host === null) {
    return plugin.state === STATE.disabled ? 'disabled' : null;
  }
  if (plugin.role !== SYSTEM_ROLE && facts.isDisabledInConfig(plugin.id)) {
    return 'disabled';
  }
  if (plugin.state === STATE.safeMode) {
    return 'safe-mode';
  }
  if (plugin.state === STATE.incompatible) {
    return 'incompatible';
  }
  return host.state === STATE.failed && host.failures === 0 ? 'not-installed' : null;
}

/** 详情卡要画的：行上有的，加上版本、接口级别、会加的东西、用到的服务、来源和顶上的提示。 */
export function pluginDetailOf(plugin: InstalledPlugin, facts: DetailFacts): PluginDetail {
  const { app, isHostOnline } = facts;
  const row = pluginRowOf(plugin, facts);
  const reloadBlock = reloadBlockOf(plugin, facts);
  return {
    ...row,
    canReload: reloadBlock === null && (plugin.host === null || isHostOnline),
    reloadBlock,
    isAheadOfApp: isAheadOfApp(plugin.version, app),
    requiredApi: plugin.requiredApi,
    appChannel: app.channel,
    appApi: app.api,
    addedKinds: addedKindsOf(plugin),
    services: servicesOf(plugin),
    source: sourceOfRole(plugin.role),
    halves: halvesOf(plugin),
    alerts: alertsOf(plugin),
  };
}
