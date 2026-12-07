import {
  CONTRIBUTION_KINDS,
  isChannelAheadOf,
  isFullVersion,
  isPluginDiagnosticCode,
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
export interface AppFacts {
  readonly channel: ReleaseChannel;
  readonly api: number;
}

const SYSTEM_ROLE = 'system';
const DISABLED_STATE = 'disabled';
const SAFE_MODE_STATE = 'safe-mode';
const HOST_SERVICE = 'remote';

/** 列表里的一行。 */
export interface PluginRow {
  readonly id: string;
  readonly name: PluginName;
  readonly icon: string | undefined;
  readonly version: string;
  readonly role: string;
  readonly state: string;
  /** 开关是开的：没停用就是开着（安全模式下没起，配置里仍是启用）。 */
  readonly isOn: boolean;
  /** 系统插件不能停用：没有开关，画一个「锁定」。 */
  readonly isLocked: boolean;
  /** 开关现在点得动：连着本机 host，不是系统插件，不在安全模式里（安全模式下改了也起不来）。 */
  readonly canToggle: boolean;
}

/**
 * 列表里的一行。`isHostOnline` 是本机 host 现在在不在线：启用、停用都要经它写配置。
 */
export function pluginRowOf(plugin: InstalledPlugin, isHostOnline: boolean): PluginRow {
  const isLocked = plugin.role === SYSTEM_ROLE;
  return {
    id: plugin.id,
    name: plugin.name,
    icon: plugin.icon,
    version: plugin.version,
    role: plugin.role,
    state: plugin.state,
    isOn: plugin.state !== DISABLED_STATE,
    isLocked,
    canToggle: isHostOnline && !isLocked && plugin.state !== SAFE_MODE_STATE,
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
    case 'running':
      return [];
    case 'failed':
      return [
        {
          kind: 'failed',
          reasons: reasonsOf(plugin, FAILED_CODES),
          failures: plugin.host?.failures ?? 0,
        },
      ];
    case 'incompatible':
      return [{ kind: 'incompatible', reasons: reasonsOf(plugin, INCOMPATIBLE_CODES) }];
    case 'waiting':
      return [{ kind: 'waiting', reasons: reasonsOf(plugin, WAITING_CODES) }];
    case DISABLED_STATE:
      return [{ kind: 'disabled' }];
    case SAFE_MODE_STATE:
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
export interface HalvesState {
  readonly client: string;
  readonly host: string;
}

/** 详情卡要画的。 */
export interface PluginDetail extends PluginRow {
  readonly canReload: boolean;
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

function isAheadOfApp(version: string, app: AppFacts): boolean {
  return isFullVersion(version) && isChannelAheadOf(parseVersion(version).channel, app.channel);
}

function halvesOf(plugin: InstalledPlugin): HalvesState | null {
  const { clientState, host } = plugin;
  if (clientState === null || host === null || clientState === host.state) {
    return null;
  }
  return { client: clientState, host: host.state };
}

/** 详情卡要画的：行上有的，加上版本、接口级别、会加的东西、用到的服务、来源和顶上的提示。 */
export function pluginDetailOf(
  plugin: InstalledPlugin,
  app: AppFacts,
  isHostOnline: boolean,
): PluginDetail {
  const row = pluginRowOf(plugin, isHostOnline);
  return {
    ...row,
    // 停用着的重新加载没有意义，host 也会拒（CONFLICT）；安全模式下没起；没有连上本机 host 时也点不了
    canReload: isHostOnline && row.isOn && plugin.state !== SAFE_MODE_STATE,
    isAheadOfApp: isAheadOfApp(plugin.version, app),
    requiredApi: plugin.requiredApi,
    appChannel: app.channel,
    appApi: app.api,
    addedKinds: addedKindsOf(plugin),
    services: servicesOf(plugin),
    source: SOURCE_BY_ROLE[plugin.role] ?? null,
    halves: halvesOf(plugin),
    alerts: alertsOf(plugin),
  };
}
