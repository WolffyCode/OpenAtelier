import {
  KERNEL_CONTRACTS,
  type CapabilityLine,
  type MarketPlugin,
  type PluginList,
} from '@openatelier/protocol';
import { compareVersions } from '@openatelier/sdk';
import { installedCardOf, isInstalled, type PluginCardView } from './plugin-cards.ts';
import { noticesOf, type NoticeView } from './plugin-notices.ts';

/*
 * 一个插件的详情（需求 0257，设置定稿第 4.4.6 节）：骨架里有数据的那几节都在这里算好。纯函数。
 */

/** 信任说明（设计第 14.5 节）：有前端部分、有后台部分、不是官方插件，各一句。 */
export type TrustLine = 'page-code' | 'host-code' | 'not-official';

/** 详情的「要求」里一行：要的系统插件第几版、要的服务第几版，现在满足没有。 */
export interface RequirementLine {
  readonly kind: 'plugin' | 'service';
  readonly name: string;
  readonly wanted: string;
  readonly isOptional: boolean;
  /** 本机装着、版本够；服务看有没有装着的插件提供它。 */
  readonly isMet: boolean;
}

/** 这个插件现在能点的几样。 */
export interface DetailActions {
  readonly canToggle: boolean;
  readonly canReload: boolean;
  readonly canRollback: boolean;
  readonly canUninstall: boolean;
  readonly canInstall: boolean;
  readonly canUpdate: boolean;
}

/** 详情显示什么；插件不在列表里了是 null。 */
export interface PluginDetailView {
  readonly plugin: MarketPlugin;
  readonly card: PluginCardView;
  /** 这个插件的提示（有问题、改用兜底的那份、撤回）。 */
  readonly notices: readonly NoticeView[];
  readonly actions: DetailActions;
  readonly trust: readonly TrustLine[];
  /** 能力按风险排：高、中、低。 */
  readonly capabilities: readonly CapabilityLine[];
  readonly requirements: readonly RequirementLine[];
  /** 谁在用它：别的插件 `requires.plugins` 里有它，或要它提供的服务。 */
  readonly usedBy: readonly MarketPlugin['name'][];
}

const RISK_ORDER: readonly string[] = ['high', 'mid', 'low'];

function trustOf(plugin: MarketPlugin): TrustLine[] {
  return [
    ...(plugin.hasPage ? (['page-code'] as const) : []),
    ...(plugin.hasHost ? (['host-code'] as const) : []),
    ...(plugin.kind === 'personal' ? (['not-official'] as const) : []),
  ];
}

function sortedCapabilities(lines: readonly CapabilityLine[]): CapabilityLine[] {
  return lines.toSorted((a, b) => RISK_ORDER.indexOf(a.risk) - RISK_ORDER.indexOf(b.risk));
}

// 装着的版本够不够；版本号认不出的当不够，写出来让人看
function isAtLeast(version: string | undefined, wanted: string): boolean {
  if (version === undefined) {
    return false;
  }
  try {
    return compareVersions(version, wanted) >= 0;
  } catch {
    // 版本号认不出：不知道够不够，当不够
    return false;
  }
}

function requirementsOf(plugin: MarketPlugin, list: PluginList): RequirementLine[] {
  const byId = new Map(list.plugins.map((each) => [each.id, each]));
  const provided = new Set(
    list.plugins.filter(isInstalled).flatMap((each) => each.contributes.services),
  );
  const plugins = Object.entries(plugin.requires.plugins).map(([id, required]) => ({
    kind: 'plugin' as const,
    name: id,
    wanted: required.minVersion,
    isOptional: required.optional,
    isMet: isAtLeast(byId.get(id)?.version, required.minVersion),
  }));
  const services = Object.entries(plugin.requires.services).map(([name, required]) => ({
    kind: 'service' as const,
    name,
    wanted: required.version,
    isOptional: required.optional,
    // 内核服务（openatelier.shell/…）壳子一直提供，不归哪个插件
    isMet: provided.has(name) || KERNEL_CONTRACTS.has(name),
  }));
  return [...plugins, ...services];
}

function usedByOf(plugin: MarketPlugin, list: PluginList): MarketPlugin['name'][] {
  const services = new Set(plugin.contributes.services);
  return list.plugins
    .filter((other) => other.id !== plugin.id && isInstalled(other))
    .filter(
      (other) =>
        Object.hasOwn(other.requires.plugins, plugin.id) ||
        Object.keys(other.requires.services).some((name) => services.has(name)),
    )
    .map((other) => other.name);
}

const NOTHING_ALLOWED: DetailActions = {
  canToggle: false,
  canReload: false,
  canRollback: false,
  canUninstall: false,
  canInstall: false,
  canUpdate: false,
};

function isReloadable(plugin: MarketPlugin): boolean {
  return (
    plugin.state === 'running' ||
    (plugin.state === 'disabled' && plugin.disabledReason === 'problem')
  );
}

// 有操作在进行时什么都不能点（同一个插件一次只做一件，设计第 14.3 节）；系统插件不能停用、不能卸载
function actionsOf(plugin: MarketPlugin): DetailActions {
  if (plugin.operation !== undefined) {
    return NOTHING_ALLOWED;
  }
  const isInstallable = plugin.latest?.isInstallable === true;
  if (!isInstalled(plugin)) {
    return { ...NOTHING_ALLOWED, canInstall: isInstallable };
  }
  const isCustom = plugin.kind !== 'system';
  return {
    canToggle: isCustom,
    canReload: isReloadable(plugin),
    canRollback: plugin.previousVersion !== undefined,
    canUninstall: isCustom,
    canInstall: false,
    canUpdate: plugin.hasUpdate && isInstallable,
  };
}

/** 这个插件的详情；不在列表里了回 null。 */
export function pluginDetailOf(list: PluginList, id: string): PluginDetailView | null {
  const plugin = list.plugins.find((each) => each.id === id);
  if (plugin === undefined) {
    return null;
  }
  const capabilities = isInstalled(plugin)
    ? plugin.capabilities
    : (plugin.latest?.capabilities ?? []);
  return {
    plugin,
    card: installedCardOf(plugin),
    notices: noticesOf(list).filter((notice) => notice.pluginId === id),
    actions: actionsOf(plugin),
    trust: trustOf(plugin),
    capabilities: sortedCapabilities(capabilities),
    requirements: requirementsOf(plugin, list),
    usedBy: usedByOf(plugin, list),
  };
}
